"""
Reporting.

A report is a plain dict — title, columns, rows, summary, metadata — and CSV is one renderer over
it. A PDF (or scheduled email) renderer can consume the same structure without touching queries,
so the report definitions stay in one place.
"""

import csv
import io
import json
from collections import Counter
from datetime import date, datetime, timezone
from typing import Any, Callable, Dict, List, Optional

from sqlalchemy.orm import Session

from app.core.messages import is_refusal
from app.models.bot import Bot
from app.models.conversation import Conversation, ConversationStatus, Message, MessageSender
from app.models.lead import Lead
from app.models.meeting import Meeting
from app.models.project import Project
from app.services.analytics_service import AnalyticsService, parse_window, unique_visitors


def _meta(message: Message) -> Dict[str, Any]:
    try:
        payload = json.loads(message.metadata_json or "{}")
    except (ValueError, TypeError):
        return {}
    return payload if isinstance(payload, dict) else {}


def _turn(question: Message, reply: Message) -> Dict[str, Any]:
    """One question/answer pair with how it was produced."""
    meta = _meta(reply)
    sources = meta.get("sources") or []
    stage = meta.get("stage")
    # A follow-up question ("What's your name?") is appended to the answer, so a refusal is the
    # first paragraph of the message, not the whole of it.
    leading = (reply.content or "").split("\n\n")[0]
    if meta.get("type") in ("greeting", "idle_prompt", "contact_captured") or stage == "lead_capture":
        reply_type = "flow"
    elif not sources and (is_refusal(reply.content) or is_refusal(leading)):
        reply_type = "unanswered"
    elif not sources:
        # Scheduling, contact acknowledgement or a scripted next step: not a knowledge answer.
        reply_type = "flow"
    else:
        reply_type = "answer"
    return {
        "asked_at": question.timestamp.isoformat() if question.timestamp else None,
        "answered_at": reply.timestamp.isoformat() if reply.timestamp else None,
        "question": question.content,
        "answer": reply.content,
        "reply_type": reply_type,
        "answered": reply_type == "answer",
        "confidence": round(float(meta.get("confidence") or 0.0), 3),
        "sources": [
            {
                "source_name": source.get("source_name"),
                "similarity_score": source.get("similarity_score"),
            }
            for source in sources
            if isinstance(source, dict)
        ],
    }


def _pair_turns(messages: List[Message]) -> List[Dict[str, Any]]:
    """Pair every visitor message with the assistant reply that followed it.

    Assistant messages that precede any question (the greeting, an idle nudge) are not turns and
    are reported separately.
    """
    turns: List[Dict[str, Any]] = []
    pending: Optional[Message] = None
    for message in messages:
        if message.sender == MessageSender.USER.value:
            if pending is not None:
                turns.append({
                    "asked_at": pending.timestamp.isoformat() if pending.timestamp else None,
                    "answered_at": None,
                    "question": pending.content,
                    "answer": "",
                    "reply_type": "no_reply",
                    "answered": False,
                    "confidence": 0.0,
                    "sources": [],
                })
            pending = message
            continue
        if message.sender != MessageSender.ASSISTANT.value:
            continue
        if pending is None:
            continue
        turns.append(_turn(pending, message))
        pending = None
    if pending is not None:
        turns.append({
            "asked_at": pending.timestamp.isoformat() if pending.timestamp else None,
            "answered_at": None,
            "question": pending.content,
            "answer": "",
            "reply_type": "no_reply",
            "answered": False,
            "confidence": 0.0,
            "sources": [],
        })
    return turns


def _lead_dict(lead: Optional[Lead]) -> Optional[Dict[str, Any]]:
    if lead is None:
        return None
    return {
        "id": lead.id,
        "name": lead.name,
        "phone": lead.phone,
        "email": lead.email,
        "preferred_contact": lead.preferred_contact,
        "preferred_time": lead.preferred_time,
        "requirements": lead.requirements,
        "intent": lead.intent,
        "location": lead.location,
        "budget_max": lead.budget_max,
        "status": lead.status,
        "source": lead.source,
        "meeting_requested": lead.meeting_requested,
        "created_at": lead.created_at.isoformat() if lead.created_at else None,
    }


def _mask(value: Optional[str], keep: int = 3) -> str:
    """Show only the tail of a phone/email so exports stay useful without exposing full PII."""
    if not value:
        return ""
    text = str(value)
    return f"{'*' * max(len(text) - keep, 0)}{text[-keep:]}"


def _scope_bots(db: Session, bot_id: Optional[int], user_id: Optional[int]) -> List[Bot]:
    query = db.query(Bot)
    if bot_id is not None:
        query = query.filter(Bot.id == bot_id)
    if user_id is not None:
        query = query.join(Project, Project.id == Bot.project_id).filter(Project.user_id == user_id)
    return query.all()


class ReportingService:

    KINDS = (
        "conversations", "leads", "bot_usage", "intents", "handoffs", "unanswered",
        "chats", "queries",
    )

    @classmethod
    def build(
        cls,
        db: Session,
        kind: str,
        start: Optional[date] = None,
        end: Optional[date] = None,
        bot_id: Optional[int] = None,
        user_id: Optional[int] = None,
    ) -> Dict[str, Any]:
        if kind not in cls.KINDS:
            raise ValueError(f"Unknown report kind: {kind}")

        window_start, window_end = parse_window(start, end)
        bots = _scope_bots(db, bot_id, user_id)
        bot_ids = [b.id for b in bots]
        bot_names = {b.id: b.name for b in bots}
        projects_by_id = {
            project.id: project
            for project in db.query(Project).filter(
                Project.id.in_({b.project_id for b in bots} or {-1})
            ).all()
        }
        industry_by_bot = {
            bot.id: (
                projects_by_id[bot.project_id].industry
                if bot.project_id in projects_by_id
                else ""
            )
            for bot in bots
        }

        convos = AnalyticsService._conversations(db, bot_ids, window_start, window_end)
        convo_ids = [c.id for c in convos]
        messages = AnalyticsService._messages(db, convo_ids)
        message_counts = Counter(m.conversation_id for m in messages)

        leads_query = db.query(Lead).filter(
            Lead.created_at >= window_start, Lead.created_at <= window_end
        )
        if bot_id is not None:
            leads_query = leads_query.filter(Lead.bot_id == bot_id)
        elif user_id is not None:
            leads_query = leads_query.filter(Lead.bot_id.in_(bot_ids or [-1]))
        leads = leads_query.order_by(Lead.created_at.asc()).all()

        lead_convo_ids = {lead.conversation_id for lead in leads if lead.conversation_id}

        def handoff(convo: Conversation) -> bool:
            return convo.status in (
                ConversationStatus.HANDOFF_REQUESTED.value,
                ConversationStatus.HANDED_OFF.value,
            )

        def resolved(convo: Conversation) -> bool:
            return convo.id in lead_convo_ids or (
                convo.status == ConversationStatus.ENDED.value and not handoff(convo)
            )

        if kind == "conversations":
            columns = [
                "conversation_id", "bot", "started_at", "intent", "status",
                "messages", "lead_captured", "handoff", "resolved",
            ]
            rows = [
                [
                    c.id, bot_names.get(c.bot_id, ""), c.started_at.isoformat(), c.intent or "",
                    c.status, message_counts.get(c.id, 0),
                    "yes" if c.id in lead_convo_ids else "no",
                    "yes" if handoff(c) else "no",
                    "yes" if resolved(c) else "no",
                ]
                for c in convos
            ]
            summary = {"conversations": len(convos)}

        elif kind == "leads":
            columns = [
                "lead_id", "created_at", "bot", "name", "phone_masked", "email_masked",
                "preferred_contact", "preferred_time", "intent", "location", "budget_max",
                "meeting_requested", "status", "source",
            ]
            # Admin scope stays masked. The owner's own export is the unmasked one served by
            # /api/bots/{id}/leads.csv — they need the number to call the person.
            rows = [
                [
                    lead.id, lead.created_at.isoformat(), bot_names.get(lead.bot_id, ""), lead.name,
                    _mask(lead.phone, 4), _mask(lead.email, 6), lead.preferred_contact,
                    lead.preferred_time or "", lead.intent or "", lead.location or "",
                    lead.budget_max or "", "yes" if lead.meeting_requested else "no",
                    lead.status, lead.source,
                ]
                for lead in leads
            ]
            summary = {"leads": len(leads)}

        elif kind == "bot_usage":
            columns = [
                "bot_id", "bot", "status", "conversations", "unique_users", "messages",
                "leads", "handoffs", "resolution_rate",
            ]
            rows = []
            for bot in bots:
                bot_convos = [c for c in convos if c.bot_id == bot.id]
                bot_messages = [m for m in messages if m.conversation_id in {c.id for c in bot_convos}]
                bot_resolved = [c for c in bot_convos if resolved(c)]
                rows.append([
                    bot.id, bot.name, bot.status, len(bot_convos),
                    unique_visitors(bot_convos), len(bot_messages),
                    sum(1 for lead in leads if lead.bot_id == bot.id),
                    sum(1 for c in bot_convos if handoff(c)),
                    round(len(bot_resolved) / len(bot_convos) * 100, 1) if bot_convos else 0.0,
                ])
            summary = {"bots": len(bots), "conversations": len(convos)}

        elif kind == "intents":
            columns = ["intent", "conversations", "share_pct"]
            counts = Counter((c.intent or "unknown").lower() for c in convos)
            total = len(convos)
            rows = [
                [intent, count, round(count / total * 100, 1) if total else 0.0]
                for intent, count in counts.most_common()
            ]
            summary = {"conversations": total}

        elif kind == "handoffs":
            columns = ["conversation_id", "bot", "started_at", "status", "last_message_at", "messages"]
            rows = []
            for convo in convos:
                if not handoff(convo):
                    continue
                thread = [m for m in messages if m.conversation_id == convo.id]
                last = thread[-1].timestamp.isoformat() if thread else ""
                rows.append([
                    convo.id, bot_names.get(convo.bot_id, ""), convo.started_at.isoformat(),
                    convo.status, last, len(thread),
                ])
            summary = {"handoffs": len(rows)}

        elif kind == "chats":
            # One row per chat, with the numbers a manager reads first: how much was asked, how
            # much was answered, and whether the chat produced a lead.
            leads_by_convo = {lead.conversation_id: lead for lead in leads if lead.conversation_id}
            unanswered_counts = Counter(
                row["conversation_id"] for row in AnalyticsService._unanswered(messages, convos)
            )
            messages_by_convo: Dict[int, List[Message]] = {}
            for message in messages:
                messages_by_convo.setdefault(message.conversation_id, []).append(message)
            columns = [
                "conversation_id", "started_at", "bot", "industry", "status", "intent", "channel",
                "messages", "user_queries", "unanswered", "lead_name", "lead_phone", "lead_email",
                "lead_status",
            ]
            rows = []
            for convo in convos:
                thread = messages_by_convo.get(convo.id, [])
                turns = _pair_turns(thread)
                lead = leads_by_convo.get(convo.id)
                rows.append([
                    convo.id,
                    convo.started_at.isoformat(),
                    bot_names.get(convo.bot_id, ""),
                    industry_by_bot.get(convo.bot_id, ""),
                    convo.status,
                    convo.intent or "",
                    convo.channel or "",
                    len(thread),
                    sum(1 for turn in turns if turn["reply_type"] != "flow"),
                    unanswered_counts.get(convo.id, 0),
                    lead.name if lead else "",
                    lead.phone if lead else "",
                    (lead.email or "") if lead else "",
                    lead.status if lead else "",
                ])
            summary = {
                "chats": len(convos),
                "with_lead": len([row for row in rows if row[10]]),
                "unanswered": sum(unanswered_counts.values()),
            }

        elif kind == "queries":
            # Every visitor question with the answer it received — the analysis view for
            # "what are people asking and how well did the bot do".
            by_convo = {convo.id: convo for convo in convos}
            messages_by_convo = {}
            for message in messages:
                messages_by_convo.setdefault(message.conversation_id, []).append(message)
            columns = [
                "conversation_id", "asked_at", "bot", "industry", "question", "response",
                "reply_type", "answered", "confidence", "sources",
            ]
            rows = []
            for convo_id, thread in messages_by_convo.items():
                convo = by_convo.get(convo_id)
                if convo is None:
                    continue
                for turn in _pair_turns(thread):
                    rows.append([
                        convo_id,
                        turn["asked_at"] or "",
                        bot_names.get(convo.bot_id, ""),
                        industry_by_bot.get(convo.bot_id, ""),
                        turn["question"].replace("\n", " "),
                        (turn["answer"] or "").replace("\n", " "),
                        turn["reply_type"],
                        "yes" if turn["answered"] else "no",
                        turn["confidence"],
                        "; ".join(
                            source.get("source_name") or "" for source in turn["sources"]
                        ).strip("; "),
                    ])
            rows.sort(key=lambda row: row[1], reverse=True)
            summary = {
                "queries": len(rows),
                "answered": sum(1 for row in rows if row[7] == "yes"),
                "unanswered": sum(1 for row in rows if row[6] == "unanswered"),
            }

        else:  # unanswered
            columns = ["conversation_id", "bot", "asked_at", "reason", "question"]
            unanswered = AnalyticsService._unanswered(messages, convos)
            convo_by_id = {c.id: c for c in convos}
            rows = [
                [
                    row["conversation_id"],
                    bot_names.get(convo_by_id[row["conversation_id"]].bot_id, ""),
                    row["asked_at"].isoformat(),
                    row["reason"],
                    row["question"],
                ]
                for row in unanswered
            ]
            summary = {"unanswered": len(rows)}

        return {
            "kind": kind,
            "title": {
                "conversations": "Conversations",
                "leads": "Leads",
                "bot_usage": "Bot usage",
                "intents": "Intent distribution",
                "handoffs": "Handoffs",
                "unanswered": "Unanswered questions",
                "chats": "Chats",
                "queries": "User queries and bot responses",
            }[kind],
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "range": {
                "start": window_start.date().isoformat(),
                "end": window_end.date().isoformat(),
            },
            "filters": {
                "bot_id": bot_id,
                "scope": "platform" if user_id is None else "business",
            },
            "columns": columns,
            "rows": rows,
            "summary": summary,
        }

    # ── one chat, in full ─────────────────────────────────────────────────────

    @classmethod
    def chat_report(
        cls,
        db: Session,
        conversation_id: int,
        user_id: Optional[int] = None,
    ) -> Optional[Dict[str, Any]]:
        """Everything about a single conversation: transcript pairs, lead, and analysis.

        ``user_id`` scopes the lookup to the owner's own bots. Returns None when the chat does not
        exist or belongs to somebody else, so the API can answer 404 without leaking existence.
        """
        convo = db.query(Conversation).filter(Conversation.id == conversation_id).first()
        if convo is None:
            return None
        bot = db.query(Bot).filter(Bot.id == convo.bot_id).first()
        project = (
            db.query(Project).filter(Project.id == bot.project_id).first() if bot else None
        )
        if user_id is not None and (project is None or project.user_id != user_id):
            return None

        thread = (
            db.query(Message)
            .filter(Message.conversation_id == convo.id)
            .order_by(Message.timestamp.asc(), Message.id.asc())
            .all()
        )
        lead = (
            db.query(Lead)
            .filter(Lead.conversation_id == convo.id)
            .order_by(Lead.id.desc())
            .first()
        )
        meetings = (
            db.query(Meeting)
            .filter(Meeting.conversation_id == convo.id)
            .order_by(Meeting.id.asc())
            .all()
        )

        turns = _pair_turns(thread)
        notices = [
            {
                "at": message.timestamp.isoformat() if message.timestamp else None,
                "content": message.content,
                "type": _meta(message).get("type") or "notice",
            }
            for message in thread
            if message.sender == MessageSender.ASSISTANT.value
            and _meta(message).get("type") in ("greeting", "idle_prompt", "contact_captured")
        ]

        knowledge_turns = [
            turn for turn in turns if turn["reply_type"] in ("answer", "unanswered")
        ]
        answered = [turn for turn in knowledge_turns if turn["answered"]]
        scored = [turn["confidence"] for turn in answered if turn["confidence"]]
        duration = None
        if convo.started_at:
            end = convo.ended_at or (thread[-1].timestamp if thread else convo.started_at)
            duration = max(int((end - convo.started_at).total_seconds()), 0)

        handoff = convo.status in (
            ConversationStatus.HANDOFF_REQUESTED.value,
            ConversationStatus.HANDED_OFF.value,
        )
        lead_captured = bool(lead and (lead.phone or lead.email))
        resolved = lead_captured or (
            convo.status == ConversationStatus.ENDED.value and not handoff
        )
        summary_parts = [
            f"{len(knowledge_turns)} question(s) asked",
            f"{len(answered)} answered",
            f"{len(knowledge_turns) - len(answered)} unanswered",
        ]
        if lead_captured:
            summary_parts.append(f"lead captured ({lead.name or 'unnamed'})")
        else:
            summary_parts.append("no lead captured")
        if handoff:
            summary_parts.append("human handoff requested")

        return {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "conversation": {
                "id": convo.id,
                "bot_id": convo.bot_id,
                "bot": bot.name if bot else "",
                "industry": project.industry if project else "",
                "company": (
                    (bot.company_name if bot else None)
                    or (project.name if project else "")
                ),
                "status": convo.status,
                "intent": convo.intent,
                "channel": convo.channel,
                "visitor_id": convo.visitor_id,
                "started_at": convo.started_at.isoformat() if convo.started_at else None,
                "ended_at": convo.ended_at.isoformat() if convo.ended_at else None,
                "duration_seconds": duration,
                "messages": len(thread),
                "user_messages": sum(
                    1 for message in thread if message.sender == MessageSender.USER.value
                ),
                "assistant_messages": sum(
                    1 for message in thread if message.sender == MessageSender.ASSISTANT.value
                ),
            },
            "lead": _lead_dict(lead),
            "meetings": [
                {
                    "id": meeting.id,
                    "mode": meeting.mode,
                    "preferred_slot": meeting.preferred_slot,
                    "status": meeting.status,
                    "created_at": meeting.created_at.isoformat() if meeting.created_at else None,
                }
                for meeting in meetings
            ],
            "turns": turns,
            "notices": notices,
            "transcript": [
                {
                    "id": message.id,
                    "sender": message.sender,
                    "content": message.content,
                    "timestamp": message.timestamp.isoformat() if message.timestamp else None,
                }
                for message in thread
            ],
            "analysis": {
                "questions_asked": len(knowledge_turns),
                "answered": len(answered),
                "unanswered": len(knowledge_turns) - len(answered),
                "answer_rate": (
                    round(len(answered) / len(knowledge_turns) * 100, 1)
                    if knowledge_turns else 0.0
                ),
                "avg_confidence": (
                    round(sum(scored) / len(scored), 3) if scored else 0.0
                ),
                "lead_captured": lead_captured,
                "lead_fields": [
                    field for field in ("name", "phone", "email", "requirements")
                    if lead and getattr(lead, field)
                ],
                "handoff_requested": handoff,
                "resolved": resolved,
                "summary": ", ".join(summary_parts) + ".",
            },
        }

    @staticmethod
    def chat_report_table(report: Dict[str, Any]) -> Dict[str, Any]:
        """Shape a chat report as a flat table, so CSV/PDF renderers work unchanged."""
        convo = report["conversation"]
        return {
            "kind": "chat",
            "title": f"Chat report #{convo['id']} - {convo['bot']}",
            "generated_at": report["generated_at"],
            "range": {
                "start": (convo.get("started_at") or "")[:10],
                "end": (convo.get("started_at") or "")[:10],
            },
            "filters": {"conversation_id": convo["id"], "scope": "business"},
            "columns": [
                "asked_at", "question", "response", "reply_type", "answered",
                "confidence", "sources",
            ],
            "rows": [
                [
                    turn["asked_at"] or "",
                    turn["question"].replace("\n", " "),
                    (turn["answer"] or "").replace("\n", " "),
                    turn["reply_type"],
                    "yes" if turn["answered"] else "no",
                    turn["confidence"],
                    "; ".join(
                        source.get("source_name") or "" for source in turn["sources"]
                    ).strip("; "),
                ]
                for turn in report["turns"]
            ],
            "summary": {
                "bot": convo["bot"],
                "industry": convo["industry"],
                "questions_asked": report["analysis"]["questions_asked"],
                "answered": report["analysis"]["answered"],
                "lead_captured": "yes" if report["analysis"]["lead_captured"] else "no",
            },
        }

    # ── renderers ─────────────────────────────────────────────────────────────

    @staticmethod
    def to_csv(report: Dict[str, Any]) -> str:
        buffer = io.StringIO()
        writer = csv.writer(buffer, lineterminator="\n")
        writer.writerow(report["columns"])
        writer.writerows(report["rows"])
        return buffer.getvalue()

    @staticmethod
    def filename(report: Dict[str, Any]) -> str:
        return (
            f"brim_{report['kind']}_{report['range']['start']}_to_{report['range']['end']}.csv"
        )

    # ── PDF renderer ─────────────────────────────────────────────────────────
    @staticmethod
    def to_pdf(report: Dict[str, Any]) -> bytes:
        """
        Render a report dict as a PDF.

        The report structure is renderer-neutral, so this is a second presentation of the same
        rows the CSV and JSON endpoints return. Helvetica is limited to Latin-1, so text is
        transliterated with a replacement character rather than raising mid-generation.
        """
        from fpdf import FPDF

        def safe(value: Any) -> str:
            text = "" if value is None else str(value)
            return text.encode("latin-1", "replace").decode("latin-1")

        pdf = FPDF(orientation="L", unit="mm", format="A4")
        pdf.set_auto_page_break(auto=True, margin=12)
        pdf.add_page()

        pdf.set_font("Helvetica", "B", 15)
        pdf.cell(0, 9, safe(report["title"]), ln=1)
        pdf.set_font("Helvetica", "", 9)
        window = report.get("range") or {}
        pdf.cell(
            0, 6,
            safe(
                f"Generated {report.get('generated_at')}  |  Range {window.get('start')} to "
                f"{window.get('end')}  |  {len(report.get('rows') or [])} rows"
            ),
            ln=1,
        )
        for key, value in (report.get("summary") or {}).items():
            pdf.cell(0, 5, safe(f"{key}: {value}"), ln=1)
        pdf.ln(3)

        columns = report["columns"]
        rows = report["rows"]
        usable = pdf.w - 2 * pdf.l_margin
        width = usable / max(len(columns), 1)

        pdf.set_font("Helvetica", "B", 8)
        pdf.set_fill_color(238, 236, 248)
        for column in columns:
            label = str(column).replace("_", " ").title()
            pdf.cell(width, 7, safe(label)[:34], border=1, fill=True)
        pdf.ln()

        pdf.set_font("Helvetica", "", 7)
        for row in rows:
            # Keep the table on one line per record; truncate rather than wrap so page breaks
            # remain predictable.
            # Rows are positional lists (the same shape the CSV writer consumes).
            for index in range(len(columns)):
                value = row[index] if index < len(row) else ""
                pdf.cell(width, 6, safe(value)[:46], border=1)
            pdf.ln()

        if not rows:
            pdf.set_font("Helvetica", "I", 9)
            pdf.cell(0, 8, "No records in this range.", ln=1)

        return bytes(pdf.output())
