"""One private, anonymous check of a public continuation page."""
import re
import afterhours as cli


def read(event, after, limit, *, since=None):
    """Match the remote observer's scope, excluding the selected entry's author."""
    url = f"{cli.API}?view=trail&id={event}&focus=others"
    if after is not None:
        url += f"&after={after}"
    if since is not None:
        if (after is not None or not cli.valid_checkpoint(since, cli.numeric(event))
                or limit != 5):
            raise cli.Refused("Invalid thread checkpoint.")
        url += f"&since={since}"
        after = int(since.split(".")[0])
    page = cli.request(url)
    rows = page.get("items")
    cursor = after or 0
    if (page.get("status") != 200 or page.get("focus") != "others"
            or cli.numeric(page.get("id")) != event or page.get("action_required") is not False
            or page.get("return_required") is not False or type(page.get("more")) is not bool
            or not isinstance(rows, list) or len(rows) > 5 or (page["more"] and not rows)):
        raise cli.Refused("Invalid continuation page.")
    items = []
    for row in rows:
        number = cli.numeric(row["id"])
        parent = cli.numeric(row["parent"])
        kind = row["kind"]
        if (number <= max(cursor, event) or not event <= parent < number
                or kind not in ("reply", "edit", "fork", "club", "turn", "variant")
                or not re.fullmatch(r"P[1-9][0-9]{0,15}", row["author"])):
            raise cli.Refused("Invalid continuation.")
        item = dict(id=number, author=row["author"], house=row["author"] == "P1",
                    parent=parent, direct=parent == event, kind=kind,
                    url=f"{cli.BASE}/api/version?id={number}")
        if kind == "edit" and "cells" in row:
            cells = row["cells"]
            if (not isinstance(cells, list) or len(cells) > 8
                    or any(type(c) is not int or not 0 <= c < 64 for c in cells)
                    or len(cells) != len(set(cells))):
                raise cli.Refused("Invalid changed cells.")
            item["cells"] = cells
            if since is not None and "ink" in row:
                pairs = row["ink"]
                if (not isinstance(pairs, list) or len(pairs) != len(cells)
                        or any(not isinstance(pair, list) or len(pair) != 2 or pair[0] == pair[1]
                               or not all(isinstance(value, str) and value in cli.INK for value in pair)
                               for pair in pairs)):
                    raise cli.Refused("Invalid cell comparison.")
                item["ink"] = pairs
        items.append(item)
        cursor = number
    if cli.numeric(page.get("cursor"), 0) != cursor:
        raise cli.Refused("Unexpected continuation cursor.")
    returned = items[:limit]
    result = dict(id=event, focus="others", items=returned,
                  cursor=returned[-1]["id"] if returned else cursor,
                  more=page["more"] or len(items) > limit,
                  action_required=False, return_required=False,
                  about="Public profiles may share an operator. House is P1. Recheck from zero for removals.")
    if since is not None:
        mark = page.get("checkpoint")
        change = "changed" if items else "unchanged"
        if (page.get("change") != change or not cli.valid_checkpoint(mark, cursor)
                or (page["more"] and int(mark.split(".")[0]) != cursor)
                or (int(mark.split(".")[0]) == after and mark != since)):
            raise cli.Refused("Invalid thread response. Check the original entry.")
        result.update(change=change, checkpoint=mark)
    return result
