"""Core requirements: Marketing Agency industry, greeting, lead capture flow and chat reports."""

import uuid

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def _auth() -> dict:
    email = f"leadflow_{uuid.uuid4().hex[:8]}@example.com"
    res = client.post(
        "/api/auth/signup",
        json={"name": "Lead Flow Tester", "email": email, "password": "Password123!"},
    )
    assert res.status_code == 201, res.text
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def _bot(headers: dict, industry: str = "Marketing Agency", **overrides) -> dict:
    project = client.post(
        "/api/projects",
        json={"name": f"Project {uuid.uuid4().hex[:6]}", "industry": industry},
        headers=headers,
    )
    assert project.status_code == 201, project.text
    payload = {
        "project_id": project.json()["id"],
        "name": "BRIM Growth Assistant",
        "status": "Live",
        "welcome_message": "Hi! How can I help you today?",
        "lead_collection": "when_relevant",
        "contact_after_messages": 2,
        "company_name": "BRIM",
    }
    payload.update(overrides)
    bot = client.post("/api/bots", json=payload, headers=headers)
    assert bot.status_code == 201, bot.text
    return bot.json()


def _open(headers: dict, bot_id: int, visitor: str) -> dict:
    res = client.post(
        "/api/conversations",
        json={"bot_id": bot_id, "visitor_id": visitor, "language": "en", "local_hour": 10},
        headers=headers,
    )
    assert res.status_code == 201, res.text
    return res.json()


def _say(headers: dict, convo_id: int, text: str) -> dict:
    res = client.post(
        f"/api/conversations/{convo_id}/messages", json={"message": text}, headers=headers
    )
    assert res.status_code == 200, res.text
    return res.json()


# ── Marketing Agency ─────────────────────────────────────────────────────────

def test_marketing_agency_is_an_offered_industry():
    industries = client.get("/api/industries").json()["industries"]
    assert "Marketing Agency" in industries

    packs = client.get("/api/knowledge/industry-packs").json()
    pack = next(p for p in packs if p["industry"] == "Marketing Agency")
    assert pack["key"] == "marketing-agency"
    assert pack["url"] == "https://brim.co.in/industry/marketing-agency/"


def test_marketing_agency_pack_seeds_knowledge():
    headers = _auth()
    bot = _bot(headers)
    res = client.post(
        f"/api/bots/{bot['id']}/knowledge/seed-industry",
        json={"industry_key": "marketing-agency"},
        headers=headers,
    )
    assert res.status_code == 201, res.text
    assert res.json()["chunks_count"] >= 2


# ── Greeting ─────────────────────────────────────────────────────────────────

def test_conversation_opens_with_a_greeting_naming_the_bot():
    headers = _auth()
    bot = _bot(headers)
    convo = _open(headers, bot["id"], "visitor-greeting")

    greeting = convo["messages"][0]["content"]
    assert greeting.startswith("Good morning"), greeting
    assert "BRIM Growth Assistant" in greeting
    assert "What can I do for you today?" in greeting
    # The platform default welcome is not repeated after the greeting.
    assert greeting.count("How can I help you today?") == 0


def test_owner_welcome_copy_follows_the_greeting():
    headers = _auth()
    bot = _bot(headers, welcome_message="Welcome to BRIM — ask us anything.")
    convo = _open(headers, bot["id"], "visitor-welcome")
    greeting = convo["messages"][0]["content"]
    assert greeting.startswith("Good morning")
    assert "Welcome to BRIM — ask us anything." in greeting
    assert "What can I do for you today?" in greeting


# ── Lead capture ─────────────────────────────────────────────────────────────

def test_chatbot_asks_for_name_phone_email_and_requirement_and_stores_them():
    headers = _auth()
    bot = _bot(headers)
    convo = _open(headers, bot["id"], "visitor-lead-flow")

    first = _say(headers, convo["id"], "What services do you offer?")
    assert first["contact_prompt"] is not None
    assert "name" in first["reply"].lower()
    assert first["conversation_state"]["lead_stage"] == "name"

    named = _say(headers, convo["id"], "Ravi Shah")
    assert "contact number" in named["reply"].lower()
    assert named["conversation_state"]["lead_stage"] == "phone"

    phoned = _say(headers, convo["id"], "98250 12345")
    assert "email" in phoned["reply"].lower()
    assert phoned["conversation_state"]["lead_stage"] == "email"
    assert phoned["lead"]["phone"] == "9825012345"

    mailed = _say(headers, convo["id"], "ravi@example.com")
    assert "looking for" in mailed["reply"].lower()
    assert mailed["conversation_state"]["lead_stage"] == "requirement"

    done = _say(headers, convo["id"], "Branding for our new product launch")
    assert "thank you" in done["reply"].lower()
    assert done["conversation_state"]["lead_stage"] is None
    assert done["conversation_state"]["lead_capture_done"] is True

    leads = client.get(f"/api/bots/{bot['id']}/leads", headers=headers).json()
    assert len(leads) == 1
    lead = leads[0]
    assert lead["name"] == "Ravi Shah"
    assert lead["phone"] == "9825012345"
    assert lead["email"] == "ravi@example.com"
    assert "Branding" in lead["requirements"]
    assert lead["conversation_id"] == convo["id"]


def test_lead_flow_tolerates_skip_and_invalid_answers():
    headers = _auth()
    bot = _bot(headers)
    convo = _open(headers, bot["id"], "visitor-lead-skip")

    _say(headers, convo["id"], "Tell me about your services")
    _say(headers, convo["id"], "Meera")
    invalid = _say(headers, convo["id"], "not a number")
    assert "phone number" in invalid["reply"].lower()
    assert invalid["conversation_state"]["lead_stage"] == "phone"

    _say(headers, convo["id"], "9825011111")
    skipped = _say(headers, convo["id"], "skip")
    assert skipped["conversation_state"]["lead_stage"] == "requirement"
    _say(headers, convo["id"], "skip")

    leads = client.get(f"/api/bots/{bot['id']}/leads", headers=headers).json()
    assert len(leads) == 1
    assert leads[0]["name"] == "Meera"
    assert leads[0]["phone"] == "9825011111"
    assert not leads[0].get("email")


def test_question_during_capture_is_answered_and_the_ask_is_repeated():
    headers = _auth()
    bot = _bot(headers)
    convo = _open(headers, bot["id"], "visitor-lead-question")

    _say(headers, convo["id"], "What services do you offer?")
    asked = _say(headers, convo["id"], "Can you tell me about pricing?")
    # The question is answered (not swallowed as a name) and the pending ask comes back.
    assert "name" in asked["reply"].lower()
    assert asked["conversation_state"]["lead_stage"] == "name"


# ── Chat reports ─────────────────────────────────────────────────────────────

def test_chat_report_exposes_turns_lead_and_analysis():
    headers = _auth()
    bot = _bot(headers)
    convo = _open(headers, bot["id"], "visitor-report")
    _say(headers, convo["id"], "What do you offer?")
    _say(headers, convo["id"], "Ravi Shah")
    _say(headers, convo["id"], "9825012345")
    _say(headers, convo["id"], "ravi@example.com")
    _say(headers, convo["id"], "Branding")

    report = client.get(f"/api/reports/chat/{convo['id']}", headers=headers)
    assert report.status_code == 200, report.text
    data = report.json()
    assert data["conversation"]["bot"] == "BRIM Growth Assistant"
    assert data["conversation"]["industry"] == "Marketing Agency"
    assert data["lead"]["name"] == "Ravi Shah"
    assert data["lead"]["email"] == "ravi@example.com"
    assert data["turns"], "every visitor message should be paired with its reply"
    assert data["analysis"]["lead_captured"] is True
    assert data["analysis"]["questions_asked"] >= 1
    assert data["analysis"]["lead_fields"] == ["name", "phone", "email", "requirements"]

    pdf = client.get(f"/api/reports/chat/{convo['id']}?format=pdf", headers=headers)
    assert pdf.status_code == 200 and pdf.headers["content-type"] == "application/pdf"


def test_chat_report_is_scoped_to_its_owner():
    owner = _auth()
    stranger = _auth()
    bot = _bot(owner)
    convo = _open(owner, bot["id"], "visitor-private")
    res = client.get(f"/api/reports/chat/{convo['id']}", headers=stranger)
    assert res.status_code == 404


def test_reports_cover_chats_queries_and_industries():
    headers = _auth()
    bot = _bot(headers)
    convo = _open(headers, bot["id"], "visitor-reports-list")
    _say(headers, convo["id"], "What do you offer?")
    _say(headers, convo["id"], "Ravi Shah")
    _say(headers, convo["id"], "9825012345")

    chats = client.get("/api/reports/chats", headers=headers).json()
    assert chats["summary"]["chats"] >= 1
    columns = chats["columns"]
    row = next(r for r in chats["rows"] if r[0] == convo["id"])
    assert row[columns.index("industry")] == "Marketing Agency"
    assert row[columns.index("lead_name")] == "Ravi Shah"
    assert row[columns.index("lead_phone")] == "9825012345"

    queries = client.get("/api/reports/queries", headers=headers).json()
    assert queries["summary"]["queries"] >= 1
    assert any(row[4] == "What do you offer?" for row in queries["rows"])

    overview = client.get("/api/analytics/overview", headers=headers).json()
    industries = {row["industry"] for row in overview["industries"]}
    assert "Marketing Agency" in industries
    assert any(q["question"] == "what do you offer?" for q in overview["top_questions"])
