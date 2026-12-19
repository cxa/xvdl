#!/usr/bin/env python3
"""Build an unsigned Apple Shortcut plist for downloading & sharing X/Twitter videos."""

from __future__ import annotations

import plistlib
import uuid
from pathlib import Path
from typing import Any

OBJ_CHAR = "\ufffc"

ROOT = Path(__file__).resolve().parent
ICON_PATH = ROOT.parent / "extension" / "icons" / "icon-256.png"
UNSIGNED_PATH = ROOT / "XVDL.unsigned.shortcut"


def new_uuid() -> str:
    return str(uuid.uuid4()).upper()


def var_token(
    name: str, aggrandizements: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    tok: dict[str, Any] = {"Type": "Variable", "VariableName": name}
    if aggrandizements:
        tok["Aggrandizements"] = aggrandizements
    return tok


def output_token(
    action_uuid: str,
    output_name: str,
    aggrandizements: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    tok: dict[str, Any] = {
        "Type": "ActionOutput",
        "OutputUUID": action_uuid,
        "OutputName": output_name,
    }
    if aggrandizements:
        tok["Aggrandizements"] = aggrandizements
    return tok


def extension_input_token() -> dict[str, Any]:
    return {"Type": "ExtensionInput"}


def attachment(token: dict[str, Any]) -> dict[str, Any]:
    return {
        "Value": token,
        "WFSerializationType": "WFTextTokenAttachment",
    }


def token_string(*parts: str | dict[str, Any]) -> dict[str, Any]:
    """Build a WFTextTokenString with verified UTF-16 NSRange offsets."""
    text = ""
    attachments: dict[str, dict[str, Any]] = {}
    for part in parts:
        if isinstance(part, str):
            text += part
        else:
            utf16_offset = len(text.encode("utf-16-le")) // 2
            text += OBJ_CHAR
            attachments[f"{{{utf16_offset}, 1}}"] = part

    # Programmatically verify every UTF-16 offset points to U+FFFC.
    encoded = text.encode("utf-16-le")
    for range_key in attachments:
        inner = range_key.strip("{}")
        offset_str, length_str = [x.strip() for x in inner.split(",")]
        offset = int(offset_str)
        length = int(length_str)
        assert length == 1, f"Expected length 1 for {range_key}"
        unit = encoded[offset * 2 : (offset + 1) * 2]
        assert unit == OBJ_CHAR.encode("utf-16-le"), (
            f"UTF-16 offset mismatch at {range_key} in {text!r}: got {unit!r}"
        )

    value: dict[str, Any] = {"string": text}
    if attachments:
        value["attachmentsByRange"] = attachments
    return {
        "Value": value,
        "WFSerializationType": "WFTextTokenString",
    }


class ShortcutBuilder:
    def __init__(self) -> None:
        self.actions: list[dict[str, Any]] = []

    def add(self, identifier: str, params: dict[str, Any]) -> str:
        uid = params.get("UUID")
        self.actions.append(
            {
                "WFWorkflowActionIdentifier": identifier,
                "WFWorkflowActionParameters": params,
            }
        )
        return uid or ""

    def gettext(self, *parts: str | dict[str, Any], name: str = "Text") -> dict[str, Any]:
        uid = new_uuid()
        val: Any = parts[0] if len(parts) == 1 and isinstance(parts[0], str) else token_string(*parts)
        self.add("is.workflow.actions.gettext", {"WFTextActionText": val, "UUID": uid})
        return output_token(uid, name)

    def set_var(self, var_name: str, tok: dict[str, Any]) -> None:
        self.add(
            "is.workflow.actions.setvariable",
            {"WFVariableName": var_name, "WFInput": attachment(tok)},
        )

    def append_var(self, var_name: str, tok: dict[str, Any]) -> None:
        self.add(
            "is.workflow.actions.appendvariable",
            {"WFVariableName": var_name, "WFInput": attachment(tok)},
        )

    def empty_dict(self) -> dict[str, Any]:
        uid = new_uuid()
        self.add(
            "is.workflow.actions.dictionary",
            {
                "WFItems": {
                    "Value": {"WFDictionaryFieldValueItems": []},
                    "WFSerializationType": "WFDictionaryFieldValue",
                },
                "UUID": uid,
            },
        )
        return output_token(uid, "Dictionary")

    def get_value_for_key(
        self, dict_tok: dict[str, Any], key: str | dict[str, Any]
    ) -> dict[str, Any]:
        if isinstance(key, str):
            assert "." not in key, f"Dotted dictionary key forbidden: {key!r}"
        uid = new_uuid()
        key_val: Any = key if isinstance(key, str) else token_string(key)
        self.add(
            "is.workflow.actions.getvalueforkey",
            {
                "WFGetDictionaryValueType": "Value",
                "WFInput": attachment(dict_tok),
                "WFDictionaryKey": key_val,
                "UUID": uid,
            },
        )
        return output_token(uid, "Dictionary Value")

    def set_value_for_key(
        self,
        dict_tok: dict[str, Any],
        key: str | dict[str, Any],
        value: str | dict[str, Any],
    ) -> dict[str, Any]:
        if isinstance(key, str):
            assert "." not in key, f"Dotted dictionary key forbidden: {key!r}"
        uid = new_uuid()
        key_val: Any = key if isinstance(key, str) else token_string(key)
        val_param: Any = value if isinstance(value, str) else token_string(value)
        self.add(
            "is.workflow.actions.setvalueforkey",
            {
                "WFDictionary": attachment(dict_tok),
                "WFDictionaryKey": key_val,
                "WFDictionaryValue": val_param,
                "UUID": uid,
            },
        )
        return output_token(uid, "Dictionary")

    def download_url(self, *url_parts: str | dict[str, Any]) -> dict[str, Any]:
        uid = new_uuid()
        url_val: Any = (
            url_parts[0]
            if len(url_parts) == 1 and isinstance(url_parts[0], str)
            else token_string(*url_parts)
        )
        self.add(
            "is.workflow.actions.downloadurl",
            {
                "WFURL": url_val,
                "WFHTTPMethod": "GET",
                "ShowHeaders": False,
                "UUID": uid,
            },
        )
        return output_token(uid, "Contents of URL")

    def match_text(self, text_tok: dict[str, Any], pattern: str) -> dict[str, Any]:
        uid = new_uuid()
        self.add(
            "is.workflow.actions.text.match",
            {
                "text": token_string(text_tok),
                "WFMatchTextPattern": pattern,
                "WFMatchTextCaseSensitive": False,
                "ShowWhenRun": False,
                "UUID": uid,
            },
        )
        return output_token(uid, "Matches")

    def get_match_group(self, matches_tok: dict[str, Any], index: int) -> dict[str, Any]:
        uid = new_uuid()
        self.add(
            "is.workflow.actions.text.match.getgroup",
            {
                "matches": attachment(matches_tok),
                "WFGetGroupType": "Group At Index",
                "WFGroupIndex": index,
                "ShowWhenRun": False,
                "UUID": uid,
            },
        )
        return output_token(uid, "Text")

    def detect_links(self, text_tok: dict[str, Any]) -> dict[str, Any]:
        uid = new_uuid()
        self.add(
            "is.workflow.actions.detect.link",
            {"WFInput": token_string(text_tok), "UUID": uid},
        )
        return output_token(uid, "URLs")

    def first_item(self, list_tok: dict[str, Any]) -> dict[str, Any]:
        uid = new_uuid()
        self.add(
            "is.workflow.actions.getitemfromlist",
            {
                "WFInput": attachment(list_tok),
                "WFItemSpecifier": "First Item",
                "UUID": uid,
            },
        )
        return output_token(uid, "Item from List")

    def expand_url(self, url_tok: dict[str, Any]) -> dict[str, Any]:
        uid = new_uuid()
        self.add(
            "is.workflow.actions.url.expand",
            {"URL": token_string(url_tok), "UUID": uid},
        )
        return output_token(uid, "Expanded URL")

    def math_add_one(self, num_tok: dict[str, Any]) -> dict[str, Any]:
        uid = new_uuid()
        self.add(
            "is.workflow.actions.math",
            {
                "WFInput": attachment(num_tok),
                "WFMathOperation": "+",
                "WFMathOperand": "1",
                "UUID": uid,
            },
        )
        return output_token(uid, "Calculation Result")

    def round_normal(self, num_tok: dict[str, Any]) -> dict[str, Any]:
        uid = new_uuid()
        self.add(
            "is.workflow.actions.round",
            {
                "WFInput": attachment(num_tok),
                "WFRoundMode": "Normal",
                "UUID": uid,
            },
        )
        return output_token(uid, "Rounded Number")

    def count(self, list_tok: dict[str, Any]) -> dict[str, Any]:
        uid = new_uuid()
        self.add(
            "is.workflow.actions.count",
            {"Input": attachment(list_tok), "UUID": uid},
        )
        return output_token(uid, "Count")

    def set_item_name(
        self,
        item_tok: dict[str, Any],
        name_parts: tuple[str | dict[str, Any], ...],
        dont_include_ext: bool,
    ) -> dict[str, Any]:
        uid = new_uuid()
        name_val: Any = (
            name_parts[0]
            if len(name_parts) == 1 and isinstance(name_parts[0], str)
            else token_string(*name_parts)
        )
        self.add(
            "is.workflow.actions.setitemname",
            {
                "WFInput": attachment(item_tok),
                "WFName": name_val,
                "WFDontIncludeFileExtension": dont_include_ext,
                "UUID": uid,
            },
        )
        return output_token(uid, "Renamed Item")

    def choose_from_list(
        self, list_tok: dict[str, Any], prompt: str, multi: bool = True
    ) -> dict[str, Any]:
        uid = new_uuid()
        self.add(
            "is.workflow.actions.choosefromlist",
            {
                "WFInput": attachment(list_tok),
                "WFChooseFromListActionPrompt": prompt,
                "WFChooseFromListActionSelectMultiple": multi,
                "WFChooseFromListActionSelectAll": False,
                "UUID": uid,
            },
        )
        return output_token(uid, "Chosen Item")

    def share(self, input_tok: dict[str, Any]) -> None:
        self.add("is.workflow.actions.share", {"WFInput": attachment(input_tok)})

    def open_in(self, input_tok: dict[str, Any]) -> None:
        self.add(
            "is.workflow.actions.openin",
            {
                "WFInput": attachment(input_tok),
                "WFOpenInAskWhenRun": True,
                "UUID": new_uuid(),
            },
        )

    def alert(self, title: str, message: str, show_cancel: bool = False) -> None:
        self.add(
            "is.workflow.actions.alert",
            {
                "WFAlertActionTitle": title,
                "WFAlertActionMessage": message,
                "WFAlertActionCancelButtonShown": show_cancel,
            },
        )

    def exit(self) -> None:
        self.add("is.workflow.actions.exit", {})

    def if_start(
        self,
        input_tok: dict[str, Any],
        condition: int,
        *,
        number_value: str | None = None,
        string_value: str | None = None,
    ) -> str:
        gid = new_uuid()
        params: dict[str, Any] = {
            "GroupingIdentifier": gid,
            "WFControlFlowMode": 0,
            "WFInput": {
                "Type": "Variable",
                "Variable": attachment(input_tok),
            },
            "WFCondition": condition,
        }
        if number_value is not None:
            params["WFNumberValue"] = number_value
        if string_value is not None:
            params["WFConditionalActionString"] = string_value
        self.add("is.workflow.actions.conditional", params)
        return gid

    def if_else(self, gid: str) -> None:
        self.add(
            "is.workflow.actions.conditional",
            {"GroupingIdentifier": gid, "WFControlFlowMode": 1},
        )

    def if_end(self, gid: str) -> None:
        self.add(
            "is.workflow.actions.conditional",
            {"GroupingIdentifier": gid, "WFControlFlowMode": 2, "UUID": new_uuid()},
        )

    def repeat_start(self, list_tok: dict[str, Any]) -> str:
        gid = new_uuid()
        self.add(
            "is.workflow.actions.repeat.each",
            {
                "GroupingIdentifier": gid,
                "WFControlFlowMode": 0,
                "WFInput": attachment(list_tok),
                "UUID": new_uuid(),
            },
        )
        return gid

    def repeat_end(self, gid: str) -> None:
        self.add(
            "is.workflow.actions.repeat.each",
            {"GroupingIdentifier": gid, "WFControlFlowMode": 2, "UUID": new_uuid()},
        )


STATUS_REGEX = r"(?:(?:x|twitter)\.com)/(?:[^/\s?]+|i/web)/status/(\d+)"


def add_fx_video_loop(
    b: ShortcutBuilder,
    videos_tok: dict[str, Any],
    author_var_name: str,
    tag_prefix: str,
) -> None:
    """Iterate fxtwitter media.videos list and append labeled candidates + URLMap."""
    rg = b.repeat_start(videos_tok)
    item = var_token("Repeat Item")
    vid_url = b.get_value_for_key(item, "url")

    g_url = b.if_start(vid_url, 100)  # Has Any Value
    next_idx = b.math_add_one(var_token("Idx"))
    idx_int = b.round_normal(next_idx)
    b.set_var("Idx", idx_int)

    width = b.get_value_for_key(item, "width")
    height = b.get_value_for_key(item, "height")
    dur_raw = b.get_value_for_key(item, "duration")
    thumb = b.get_value_for_key(item, "thumbnail_url")

    dim_empty = b.gettext("")
    b.set_var("DimText", dim_empty)
    g_w = b.if_start(width, 100)  # Has Any Value
    g_h = b.if_start(height, 100)  # Has Any Value
    dim_val = b.gettext(" (", width, "×", height, ")")
    b.set_var("DimText", dim_val)
    b.if_end(g_h)
    b.if_end(g_w)

    g_dur = b.if_start(dur_raw, 100)  # Has Any Value
    dur_rounded = b.round_normal(dur_raw)
    dur_suffix = b.gettext(" · ", dur_rounded, "s")
    b.set_var("DurText", dur_suffix)
    b.if_else(g_dur)
    empty_dur = b.gettext("")
    b.set_var("DurText", empty_dur)
    b.if_end(g_dur)

    label = b.gettext(
        var_token("Idx"),
        f" · {tag_prefix}@",
        var_token(author_var_name),
        var_token("DimText"),
        var_token("DurText"),
    )
    b.set_var("Label", label)

    map_key = b.gettext("v", var_token("Idx"))
    updated_map = b.set_value_for_key(var_token("URLMap"), map_key, vid_url)
    b.set_var("URLMap", updated_map)

    g_thumb = b.if_start(thumb, 100)  # Has Any Value
    thumb_data = b.download_url(thumb)
    cand_with_thumb = b.set_item_name(thumb_data, (var_token("Label"),), dont_include_ext=True)
    b.append_var("Candidates", cand_with_thumb)
    b.if_else(g_thumb)
    cand_text = b.set_item_name(var_token("Label"), (var_token("Label"),), dont_include_ext=True)
    b.append_var("Candidates", cand_text)
    b.if_end(g_thumb)

    b.if_end(g_url)
    b.repeat_end(rg)


def add_vx_video_loop(
    b: ShortcutBuilder,
    media_tok: dict[str, Any],
    author_var_name: str,
    tag_prefix: str,
) -> None:
    """Iterate vxtwitter media_extended list and keep video.twimg.com items."""
    rg = b.repeat_start(media_tok)
    item = var_token("Repeat Item")
    vid_url = b.get_value_for_key(item, "url")

    g_url = b.if_start(vid_url, 99, string_value="video.twimg.com")  # Contains
    next_idx = b.math_add_one(var_token("Idx"))
    idx_int = b.round_normal(next_idx)
    b.set_var("Idx", idx_int)

    dim_empty = b.gettext("")
    b.set_var("DimText", dim_empty)
    sz = b.get_value_for_key(item, "size")
    g_sz = b.if_start(sz, 100)  # Has Any Value
    width = b.get_value_for_key(sz, "width")
    height = b.get_value_for_key(sz, "height")
    g_w = b.if_start(width, 100)  # Has Any Value
    g_h = b.if_start(height, 100)  # Has Any Value
    dim_val = b.gettext(" (", width, "×", height, ")")
    b.set_var("DimText", dim_val)
    b.if_end(g_h)
    b.if_end(g_w)
    b.if_end(g_sz)

    thumb = b.get_value_for_key(item, "thumbnail_url")

    label = b.gettext(
        var_token("Idx"),
        f" · {tag_prefix}@",
        var_token(author_var_name),
        var_token("DimText"),
    )
    b.set_var("Label", label)

    map_key = b.gettext("v", var_token("Idx"))
    updated_map = b.set_value_for_key(var_token("URLMap"), map_key, vid_url)
    b.set_var("URLMap", updated_map)

    g_thumb = b.if_start(thumb, 100)  # Has Any Value
    thumb_data = b.download_url(thumb)
    cand_with_thumb = b.set_item_name(thumb_data, (var_token("Label"),), dont_include_ext=True)
    b.append_var("Candidates", cand_with_thumb)
    b.if_else(g_thumb)
    cand_text = b.set_item_name(var_token("Label"), (var_token("Label"),), dont_include_ext=True)
    b.append_var("Candidates", cand_text)
    b.if_end(g_thumb)

    b.if_end(g_url)
    b.repeat_end(rg)


def build() -> dict[str, Any]:
    b = ShortcutBuilder()

    # 1. TweetID extraction (direct x.com/twitter.com URL or expanded t.co shortlink).
    input_text = b.gettext(extension_input_token())
    direct_matches = b.match_text(input_text, STATUS_REGEX)
    g_direct = b.if_start(direct_matches, 100)  # Has Any Value
    tid_direct = b.get_match_group(direct_matches, 1)
    b.set_var("TweetID", tid_direct)
    b.if_else(g_direct)
    links = b.detect_links(input_text)
    g_links = b.if_start(links, 100)  # Has Any Value
    first_link = b.first_item(links)
    expanded = b.expand_url(first_link)
    exp_matches = b.match_text(expanded, STATUS_REGEX)
    g_exp = b.if_start(exp_matches, 100)  # Has Any Value
    tid_exp = b.get_match_group(exp_matches, 1)
    b.set_var("TweetID", tid_exp)
    b.if_end(g_exp)
    b.if_end(g_links)
    b.if_end(g_direct)

    g_tid = b.if_start(var_token("TweetID"), 100)  # Has Any Value
    b.if_else(g_tid)
    b.alert(
        "XVDL",
        "Share an X post link via Share via… → XVDL.",
    )
    b.exit()
    b.if_end(g_tid)

    # 2. Init counter & URL map.
    zero_text = b.gettext("0")
    b.set_var("Idx", zero_text)
    init_map = b.empty_dict()
    b.set_var("URLMap", init_map)

    # 3. Primary API: api.fxtwitter.com (supports main post + quoted post).
    fx_resp = b.download_url("https://api.fxtwitter.com/i/status/", var_token("TweetID"))
    fx_tweet = b.get_value_for_key(fx_resp, "tweet")
    g_fx = b.if_start(fx_tweet, 100)  # Has Any Value

    default_main_author = b.gettext("x")
    b.set_var("MainAuthor", default_main_author)
    fx_author = b.get_value_for_key(fx_tweet, "author")
    g_fx_author = b.if_start(fx_author, 100)  # Has Any Value
    fx_sn = b.get_value_for_key(fx_author, "screen_name")
    g_fx_sn = b.if_start(fx_sn, 100)  # Has Any Value
    b.set_var("MainAuthor", fx_sn)
    b.if_end(g_fx_sn)
    b.if_end(g_fx_author)

    fx_media = b.get_value_for_key(fx_tweet, "media")
    g_fx_media = b.if_start(fx_media, 100)  # Has Any Value
    main_videos = b.get_value_for_key(fx_media, "videos")
    g_main_vids = b.if_start(main_videos, 100)  # Has Any Value
    add_fx_video_loop(b, main_videos, "MainAuthor", "")
    b.if_end(g_main_vids)
    b.if_end(g_fx_media)

    fx_quote = b.get_value_for_key(fx_tweet, "quote")
    g_fx_quote = b.if_start(fx_quote, 100)  # Has Any Value
    default_quote_author = b.gettext("x")
    b.set_var("QuoteAuthor", default_quote_author)
    fx_q_author = b.get_value_for_key(fx_quote, "author")
    g_fx_q_author = b.if_start(fx_q_author, 100)  # Has Any Value
    fx_q_sn = b.get_value_for_key(fx_q_author, "screen_name")
    g_fx_q_sn = b.if_start(fx_q_sn, 100)  # Has Any Value
    b.set_var("QuoteAuthor", fx_q_sn)
    b.if_end(g_fx_q_sn)
    b.if_end(g_fx_q_author)

    fx_q_media = b.get_value_for_key(fx_quote, "media")
    g_fx_q_media = b.if_start(fx_q_media, 100)  # Has Any Value
    quote_videos = b.get_value_for_key(fx_q_media, "videos")
    g_quote_vids = b.if_start(quote_videos, 100)  # Has Any Value
    add_fx_video_loop(b, quote_videos, "QuoteAuthor", "Quote ")
    b.if_end(g_quote_vids)
    b.if_end(g_fx_q_media)
    b.if_end(g_fx_quote)

    # 4. Fallback API: api.vxtwitter.com.
    b.if_else(g_fx)
    vx_resp = b.download_url("https://api.vxtwitter.com/i/status/", var_token("TweetID"))

    vx_default_main = b.gettext("x")
    b.set_var("MainAuthor", vx_default_main)
    vx_main_author = b.get_value_for_key(vx_resp, "user_screen_name")
    g_vx_author = b.if_start(vx_main_author, 100)  # Has Any Value
    b.set_var("MainAuthor", vx_main_author)
    b.if_end(g_vx_author)

    vx_main_media = b.get_value_for_key(vx_resp, "media_extended")
    g_vx_media = b.if_start(vx_main_media, 100)  # Has Any Value
    add_vx_video_loop(b, vx_main_media, "MainAuthor", "")
    b.if_end(g_vx_media)

    vx_qrt = b.get_value_for_key(vx_resp, "qrt")
    g_vx_qrt = b.if_start(vx_qrt, 100)  # Has Any Value
    vx_default_quote = b.gettext("x")
    b.set_var("QuoteAuthor", vx_default_quote)
    vx_quote_author = b.get_value_for_key(vx_qrt, "user_screen_name")
    g_vx_q_author = b.if_start(vx_quote_author, 100)  # Has Any Value
    b.set_var("QuoteAuthor", vx_quote_author)
    b.if_end(g_vx_q_author)

    vx_quote_media = b.get_value_for_key(vx_qrt, "media_extended")
    g_vx_q_media = b.if_start(vx_quote_media, 100)  # Has Any Value
    add_vx_video_loop(b, vx_quote_media, "QuoteAuthor", "Quote ")
    b.if_end(g_vx_q_media)
    b.if_end(g_vx_qrt)

    b.if_end(g_fx)

    # 5. Count candidates -> error if 0, choose (multi-select) if >1, else auto-select.
    cand_count = b.count(var_token("Candidates"))
    g_zero = b.if_start(cand_count, 0, number_value="1")  # < 1
    b.alert(
        "XVDL",
        "No downloadable video or GIF found in this post or its quoted post.",
    )
    b.exit()
    b.if_end(g_zero)

    g_multi = b.if_start(cand_count, 2, number_value="1")  # > 1
    chosen = b.choose_from_list(
        var_token("Candidates"),
        "Select videos to share",
        multi=True,
    )
    b.set_var("Chosen", chosen)
    b.if_else(g_multi)
    b.set_var("Chosen", var_token("Candidates"))
    b.if_end(g_multi)

    # 6. Download selected video(s) into memory (never saved to Photos/Files).
    file_zero = b.gettext("0")
    b.set_var("FileIdx", file_zero)
    rg_dl = b.repeat_start(var_token("Chosen"))
    next_file_idx = b.math_add_one(var_token("FileIdx"))
    file_idx_int = b.round_normal(next_file_idx)
    b.set_var("FileIdx", file_idx_int)

    item_name = b.gettext(
        var_token(
            "Repeat Item",
            aggrandizements=[
                {"Type": "WFPropertyVariableAggrandizement", "PropertyName": "Name"}
            ],
        )
    )
    idx_matches = b.match_text(item_name, r"^(\d+)")
    chosen_idx = b.get_match_group(idx_matches, 1)
    lookup_key = b.gettext("v", chosen_idx)
    target_url = b.get_value_for_key(var_token("URLMap"), lookup_key)
    vid_data = b.download_url(target_url)
    renamed = b.set_item_name(
        vid_data,
        ("x-", var_token("TweetID"), "-video-", var_token("FileIdx")),
        dont_include_ext=False,
    )
    b.append_var("Videos", renamed)
    b.repeat_end(rg_dl)

    # 7. Open each downloaded video with the Open In app picker (zero Photos/Files residue).
    rg_open = b.repeat_start(var_token("Videos"))
    b.open_in(var_token("Repeat Item"))
    b.repeat_end(rg_open)

    icon_data = ICON_PATH.read_bytes()
    return {
        "WFWorkflowActions": b.actions,
        "WFWorkflowClientVersion": "4018.0.4",
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowHasShortcutInputVariables": True,
        "WFWorkflowIcon": {
            "WFWorkflowIconGlyphNumber": 61956,
            "WFWorkflowIconStartColor": 245754367,
            "WFWorkflowIconImageData": icon_data,
        },
        "WFWorkflowImportQuestions": [],
        "WFWorkflowInputContentItemClasses": [
            "WFURLContentItem",
            "WFStringContentItem",
            "WFRichTextContentItem",
            "WFSafariWebPageContentItem",
        ],
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowNoInputBehavior": {
            "Name": "WFWorkflowNoInputBehaviorGetClipboard",
            "Parameters": {},
        },
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": ["ActionExtension"],
        "WFQuickActionSurfaces": [],
    }


def main() -> None:
    wf = build()
    with UNSIGNED_PATH.open("wb") as f:
        plistlib.dump(wf, f, fmt=plistlib.FMT_BINARY)
    print(f"Wrote {len(wf['WFWorkflowActions'])} actions to {UNSIGNED_PATH}")


if __name__ == "__main__":
    main()
