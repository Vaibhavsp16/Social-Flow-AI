"""
Greeting engine: context → decision → message.

Decision priority is holiday > notable weather > time of day, so a festival greeting is never
buried under small talk. All wording comes from the message catalogue; this module only decides
which key to use and whether an optional light question is appropriate.
"""

import os
import re
import zlib
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

from app.core.messages import SUPPORTED_LANGUAGES, translate
from app.services.holiday_service import HolidayService
from app.services.language_service import LanguageService
from app.services.weather_service import WeatherService

DEFAULT_OFFSET_MINUTES = 330  # Asia/Kolkata


def _roll(seed: str, salt: str) -> float:
    """Deterministic 0-1 value so the same conversation always gets the same greeting."""
    return (zlib.crc32(f"{seed}:{salt}".encode("utf-8")) % 100) / 100.0


class GreetingService:

    @staticmethod
    def _time_of_day(local_hour: Optional[int], utc_offset_minutes: Optional[int]) -> int:
        if local_hour is not None and 0 <= int(local_hour) <= 23:
            return int(local_hour)
        offset = utc_offset_minutes if utc_offset_minutes is not None else DEFAULT_OFFSET_MINUTES
        shifted = datetime.now(timezone.utc) + timedelta(minutes=int(offset))
        return shifted.hour

    @staticmethod
    def _time_key(hour: int) -> str:
        if 5 <= hour < 12:
            return "greeting_morning"
        if 12 <= hour < 17:
            return "greeting_afternoon"
        if 17 <= hour < 22:
            return "greeting_evening"
        return "greeting_late_night"

    @staticmethod
    def _is_custom_welcome(welcome: Optional[str]) -> bool:
        """
        True only for copy the owner actually wrote.

        The platform default ("Hi! How can I help you today?") is identical to the generic
        intent question, so honouring it would greet the visitor and then ask the same thing.
        """
        candidate = (welcome or "").strip()
        if len(candidate) < 12:
            return False
        generic = [
            translate(code, "ask_intent_general").strip().lower().rstrip(" .!?")
            for code in SUPPORTED_LANGUAGES
        ]
        normalised = candidate.lower().rstrip(" .!?")
        # Only the exact platform default is suppressed: it is the same sentence the greeting would
        # ask anyway. Anything else was chosen by the owner and must be shown — matching on a
        # substring meant "Hi! How can I help you today with Real Estate?" was silently replaced by
        # the generic welcome, which looked like the configured greeting had been ignored.
        if normalised in generic:
            return False
        # "Hi! How can I help you today?" is the same default with a hello in front: the greeting
        # already says hello, so repeating it would double the salutation.
        without_salutation = re.sub(r"^(hi|hello|hey)[!,.\s]+", "", normalised).strip()
        if without_salutation in generic:
            return False
        return not any(phrase and normalised == phrase for phrase in generic)



    @classmethod
    def preview(
        cls,
        welcome: Optional[str] = None,
        language: Optional[str] = None,
        bot_name: Optional[str] = None,
    ) -> str:
        """
        The exact first message a visitor sees, for the bot editor.

        The editor used to show the stored `welcome_message`, which the greeting deliberately
        ignores when it is the platform default — so the bot page and the chat disagreed. Both
        now read this one function.
        """
        return cls.build(
            bot_name=bot_name or "your assistant",
            language=language,
            include_engagement=False,
            welcome=welcome,
        )["text"]

    @classmethod
    def build(
        cls,
        bot_name: str,
        language: Optional[str] = None,
        city: Optional[str] = None,
        region: Optional[str] = None,
        local_hour: Optional[int] = None,
        utc_offset_minutes: Optional[int] = None,
        language_hint: Optional[str] = None,
        include_engagement: bool = True,
        seed: str = "new-conversation",
        industry: Optional[str] = None,
        welcome: Optional[str] = None,
    ) -> Dict[str, Any]:
        lang = (
            LanguageService.normalise(language)
            or LanguageService.normalise(language_hint)
            or "en"
        )

        hour = cls._time_of_day(local_hour, utc_offset_minutes)
        time_key = cls._time_key(hour)
        time_of_day = time_key.replace("greeting_", "")

        # The property-flavoured greetings and intent question only fit a Real Estate bot.
        # Every other industry gets the neutral variants, so an FMCG bot never introduces
        # itself as "the property assistant for Prycoons".
        is_property_bot = (industry or "").strip().lower() == "real estate"
        if not is_property_bot:
            time_key = f"{time_key}_general"
        intent_key = "ask_intent" if is_property_bot else "ask_intent_general"

        holiday = HolidayService.on(language=lang)
        weather = WeatherService.get(city) if city else {"available": False}

        engagement_enabled = os.getenv("ENGAGEMENT_ENABLED", "true").lower() in ("1", "true", "yes")
        weather_probability = float(os.getenv("WEATHER_MENTION_PROBABILITY", "0.35"))

        greet_weather = bool(
            weather.get("available")
            and (weather.get("notable") or _roll(seed, "weather") < weather_probability)
        )

        # Opening line: a real greeting first (holiday > time of day), then the owner's welcome
        # copy or the standard open question. The greeting is what tells a visitor they reached a
        # person-like assistant rather than a form, so it is never dropped.
        greeting_key = time_key  # already carries the _general suffix for non-property bots
        decision = "welcome"
        if holiday.get("is_holiday") and holiday.get("name"):
            holiday_name = holiday.get("localised_name") or holiday["name"]
            greeting_line = translate(
                lang,
                "greeting_holiday" if is_property_bot else "greeting_holiday_general",
                bot=bot_name,
                holiday=holiday_name,
            )
            decision = "holiday"
        else:
            greeting_line = translate(lang, greeting_key, bot=bot_name)

        if cls._is_custom_welcome(welcome):
            # A bot's saved welcome message is the owner's copy — use it verbatim after the
            # greeting instead of replacing it.
            body = welcome.strip()
            decision = "custom_welcome"
            # A statement gets the open question appended; copy that already asks something
            # ("How can I help you today?") must not be followed by a second question.
            if "?" not in body:
                body = f"{body}\n\n{translate(lang, 'welcome_question').strip()}"
        else:
            body = translate(lang, "welcome_question").strip()

        text = f"{greeting_line}\n\n{body}"

        engagement = None

        return {
            "text": text,
            "language": lang,
            "decision": decision,
            "context": {
                "time_of_day": time_of_day,
                "local_hour": hour,
                "city": city,
                "region": region,
                "holiday": holiday.get("name") if holiday["is_holiday"] else None,
                "weather_available": bool(weather.get("available")),
                "weather_summary": weather.get("summary") if weather.get("available") else None,
                "engagement": engagement,
            },
        }
