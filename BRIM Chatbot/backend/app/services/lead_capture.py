"""Conversational lead capture for every industry.

The contact card is a shortcut most visitors never open. This flow asks the four things a sales
team needs to act on — name, phone, email and the requirement — one question per message, in the
visitor's own language. Each answer is saved the moment it arrives, so a visitor who walks away
halfway still leaves a usable lead.
"""

import re
from typing import Any, Dict, Optional

from app.core.messages import translate
from app.core.use_cases import get_lead_policy
from app.services import contact_service

# Order matters: the flow walks this tuple.
STAGES = ("name", "phone", "email", "requirement")

DEFAULT_AFTER_MESSAGES = 3

_ASK_KEYS = {
    "name": "leadflow_ask_name",
    "phone": "leadflow_ask_phone",
    "email": "leadflow_ask_email",
    "requirement": "leadflow_ask_requirement",
}
_RETRY_KEYS = {
    "name": "leadflow_name_retry",
    "phone": "leadflow_phone_retry",
    "email": "leadflow_email_retry",
}

# Something a visitor types while a question is pending: a real question deserves an answer from
# the knowledge base, not a re-ask of the form.
_QUESTION_WORDS = ("what", "how", "why", "when", "where", "which", "who", "can you", "do you", "does")


def has_contact(lead: Any) -> bool:
    return bool(lead and (getattr(lead, "phone", None) or getattr(lead, "email", None)))


def allowed(bot: Any) -> bool:
    """Whether this bot may collect contact details at all."""
    return get_lead_policy(getattr(bot, "lead_collection", None)) != "never"


def threshold(bot: Any) -> int:
    """How many assistant messages before the flow opens. 0 disables it."""
    raw = getattr(bot, "contact_after_messages", None)
    try:
        return int(raw) if raw is not None else DEFAULT_AFTER_MESSAGES
    except (TypeError, ValueError):
        return DEFAULT_AFTER_MESSAGES


def should_start(bot: Any, lead: Any, state: Dict[str, Any], assistant_turns: int) -> bool:
    if not allowed(bot) or has_contact(lead):
        return False
    if state.get("lead_stage") in STAGES or state.get("lead_capture_done"):
        return False
    limit = threshold(bot)
    if limit <= 0:
        return False
    return assistant_turns + 1 >= max(limit, 2)


def start_text(language: str, company: str) -> str:
    return f"{translate(language, 'leadflow_intro')} {translate(language, 'leadflow_ask_name')}".strip()


def ask_text(stage: str, state: Dict[str, Any], language: str, company: str) -> str:
    return translate(
        language,
        _ASK_KEYS[stage],
        name=state.get("lead_name") or "",
        company=company,
    ).strip()


def pending_text(state: Dict[str, Any], language: str, company: str) -> Optional[str]:
    """The question the visitor still owes an answer to, for appending after a normal reply."""
    stage = state.get("lead_stage")
    if stage not in STAGES:
        return None
    return ask_text(stage, state, language, company)


def _is_question(text: str) -> bool:
    lowered = text.strip().lower()
    if "?" in lowered:
        return True
    return any(lowered.startswith(word + " ") or lowered == word for word in _QUESTION_WORDS)


def _clean_name(text: str) -> Optional[str]:
    cleaned = (text or "").strip().strip(" .,!?")
    if not cleaned or len(cleaned) > 60:
        return None
    # "Tuesday 6pm" and "2 BHK" are scheduling or requirement answers, never a name.
    if re.search(r"\d", cleaned):
        return None
    # A message carrying a phone or email is not a name, even if it starts with "I am".
    if contact_service.extract_phone(cleaned) or contact_service.extract_email(cleaned):
        return None
    name = contact_service.extract_name(cleaned)
    if name:
        return name
    # A bare reply ("Ravi", "Ravi Shah", "रवि") — letters only, at most four words.
    if re.fullmatch(r"[^\W\d_][\w'.\- ]{1,48}", cleaned, flags=re.UNICODE):
        words = cleaned.split()
        if 1 <= len(words) <= 4 and words[0].lower() not in contact_service._NAME_STOPWORDS:
            return cleaned.title() if cleaned.isascii() else cleaned
    return None


def _result(state: Dict[str, Any], lead: Any, reply: str, captured: bool) -> Dict[str, Any]:
    return {
        "reply": reply,
        "state": state,
        "lead": contact_service.lead_payload(lead) if lead else None,
        "stage": "lead_capture",
        "captured": captured,
    }


def _advance(
    state: Dict[str, Any],
    language: str,
    company: str,
    lead: Any,
    next_stage: str,
) -> Dict[str, Any]:
    state["lead_stage"] = next_stage
    state["lead_retry_stage"] = None
    return _result(
        state,
        lead,
        ask_text(next_stage, state, language, company),
        captured=False,
    )


def _finish(state: Dict[str, Any], language: str, company: str, lead: Any) -> Dict[str, Any]:
    state["lead_stage"] = None
    state["lead_capture_done"] = True
    state["contact_captured"] = has_contact(lead)
    reply = translate(
        language,
        "leadflow_done",
        name=state.get("lead_name") or "there",
        company=company,
    )
    return _result(state, lead, reply, captured=has_contact(lead))


def _retry(state: Dict[str, Any], stage: str, language: str, lead: Any) -> Dict[str, Any]:
    state["lead_retry_stage"] = stage
    return _result(state, lead, translate(language, _RETRY_KEYS[stage]), captured=False)


def consume(
    db: Any,
    bot: Any,
    convo: Any,
    state: Dict[str, Any],
    message: str,
    language: str,
    company: str,
) -> Optional[Dict[str, Any]]:
    """Consume a reply to the pending question.

    Returns a result dict when this turn was fully handled here (value saved, re-asked, or the
    flow finished). Returns ``None`` when the visitor asked a real question instead of answering;
    the caller answers it through the normal pipeline and appends ``pending_text`` again.
    """
    stage = state.get("lead_stage")
    if stage not in STAGES:
        return None
    text = (message or "").strip()
    if not text:
        return None

    skip = contact_service.is_skip(text)
    lead = contact_service.find_lead_for_conversation(db, convo.id)

    if stage == "name":
        if skip:
            return _advance(state, language, company, lead, "phone")
        name = _clean_name(text)
        if not name:
            if _is_question(text):
                return None
            return _retry(state, stage, language, lead)
        state["lead_name"] = name
        # A name alone is not a lead yet: the row is created when a phone or email arrives, so
        # the leads table never fills with rows the sales team cannot act on.
        if lead is not None:
            lead = contact_service.upsert_lead(db, bot, convo, name=name, source="chatbot")
            db.commit()
        return _advance(state, language, company, lead, "phone")

    if stage == "phone":
        phone = contact_service.extract_phone(text)
        if phone:
            lead = contact_service.upsert_lead(
                db, bot, convo,
                name=state.get("lead_name"),
                phone=phone,
                source="chatbot",
            )
            state["lead_phone"] = phone
            db.commit()
            return _advance(state, language, company, lead, "email")
        if skip:
            return _advance(state, language, company, lead, "email")
        if _is_question(text):
            return None
        if state.get("lead_retry_stage") == "phone":
            # Second miss: move on rather than trapping the visitor in a phone-number loop.
            return _advance(state, language, company, lead, "email")
        return _retry(state, stage, language, lead)

    if stage == "email":
        email = contact_service.extract_email(text)
        if email:
            lead = contact_service.upsert_lead(db, bot, convo, email=email, source="chatbot")
            db.commit()
            return _advance(state, language, company, lead, "requirement")
        if skip:
            return _advance(state, language, company, lead, "requirement")
        if _is_question(text):
            return None
        if state.get("lead_retry_stage") == "email":
            return _advance(state, language, company, lead, "requirement")
        return _retry(state, stage, language, lead)

    # requirement — free text, the last step
    if not skip and lead is not None:
        lead = contact_service.upsert_lead(
            db, bot, convo, requirements=text[:1000], source="chatbot"
        )
        db.commit()
    return _finish(state, language, company, lead)
