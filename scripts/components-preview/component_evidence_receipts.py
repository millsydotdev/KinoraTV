"""Small shared acceptance helpers for component screenshot receipts."""
import hashlib
import json
import math
import struct
from pathlib import Path


def actual_crop(rectangles, viewport):
    if not rectangles:
        raise ValueError("No actual geometry")
    values = [r[k] for r in rectangles for k in ("left", "top", "right", "bottom")]
    if not all(math.isfinite(v) for v in values):
        raise ValueError("Nonfinite geometry")
    if any(r["left"] >= r["right"] or r["top"] >= r["bottom"] for r in rectangles):
        raise ValueError("Empty geometry")
    box = (math.floor(min(r["left"] for r in rectangles)),
           math.floor(min(r["top"] for r in rectangles)),
           math.ceil(max(r["right"] for r in rectangles)),
           math.ceil(max(r["bottom"] for r in rectangles)))
    if not (0 <= box[0] < box[2] <= viewport[0] and 0 <= box[1] < box[3] <= viewport[1]):
        raise ValueError(f"Actual geometry clipped: {box} on {viewport}")
    return box


def png_receipt(path):
    path = Path(path)
    data = path.read_bytes()
    if len(data) < 33 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[8:16] != b"\x00\x00\x00\x0dIHDR":
        raise ValueError("Not a PNG IHDR")
    width, height = struct.unpack(">II", data[16:24])
    if not (0 < width <= 8192 and 0 < height <= 8192):
        raise ValueError("Invalid screenshot dimensions")
    return {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "size": [width, height]}


def inventory_complete(out, required, recorded):
    required = list(required)
    if len(required) != len(set(required)) or set(recorded) != set(required):
        return False
    if {p.name for p in Path(out).glob("*.png")} != set(required):
        return False
    try:
        return all(png_receipt(Path(out) / name) == recorded[name] for name in required)
    except (OSError, ValueError):
        return False


def atomic_checkpoint(path, report):
    path = Path(path)
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    pending.replace(path)


def contained_items(group, items):
    """Reject clipped/overlapping actual item or label geometry."""
    def valid(r):
        return all(math.isfinite(r[k]) for k in ("left", "top", "right", "bottom")) and r["left"] < r["right"] and r["top"] < r["bottom"]
    def inside(a, b):
        return valid(a) and valid(b) and a["left"] >= b["left"] - .5 and a["right"] <= b["right"] + .5 and a["top"] >= b["top"] - .5 and a["bottom"] <= b["bottom"] + .5
    if not items:
        return False
    rects = []
    for item in items:
        rect = item["rect"]
        labels = item["labels"]
        if not inside(rect, group) or not labels or not all(inside(label, rect) for label in labels):
            return False
        if any(min(rect["right"], prior["right"]) - max(rect["left"], prior["left"]) > .5 and
               min(rect["bottom"], prior["bottom"]) - max(rect["top"], prior["top"]) > .5 for prior in rects):
            return False
        rects.append(rect)
    return True


def forced_edge_colors(image, item, group):
    """Actual RGB edge strips of one item, excluding central text and focus.
    Coordinates are integer source-pixel centers, never resized/interpolated.
    """
    if not contained_items(group, [item]):
        raise ValueError("Unqualified forced-colors item geometry")
    from collections import Counter
    r = item["rect"]
    left, top = math.ceil(r["left"]), math.ceil(r["top"])
    right, bottom = math.floor(r["right"]), math.floor(r["bottom"])
    if right-left < 12 or bottom-top < 12 or left < 0 or top < 0 or right > image.width or bottom > image.height:
        raise ValueError("Forced-colors edge strip not wholly visible")
    xs = range(left + (right-left)*3//10, left + (right-left)*7//10)
    ys = range(top + (bottom-top)*3//10, top + (bottom-top)*7//10)
    coords = {(x,y) for x in xs for y in (*range(top,top+4),*range(bottom-4,bottom))}
    coords |= {(x,y) for y in ys for x in (*range(left,left+4),*range(right-4,right))}
    # Reject any location inside measured actual glyph boxes.
    coords = {(x,y) for x,y in coords if not any(q["left"] <= x+.5 <= q["right"] and q["top"] <= y+.5 <= q["bottom"] for q in item["labels"])}
    if len(coords) < 16:
        raise ValueError("Too little label-free forced edge geometry")
    return Counter(image.getpixel(xy) for xy in coords)


def reciprocal_forced_selection(rest_image, selected_image, rest, selected):
    """Require a shared actual edge color present only when either item is
    selected; this is not a contrast or total forced-colors conformance claim.
    """
    def item(frame, label):
        return next(value for value in frame["items"] if value["label"] == label)
    week_on, month_off = item(rest,"Week"), item(rest,"Month")
    week_off, month_on = item(selected,"Week"), item(selected,"Month")
    if any(value["hover"] or value["active"] for value in [week_on,month_off,week_off,month_on]) or any(frame["focus"] and frame["focus"]["visible"] for frame in [rest,selected]):
        raise ValueError("Hovered, pressed, or keyboard-focused forced comparison")
    on_week=forced_edge_colors(rest_image,week_on,rest["rect"])
    off_week=forced_edge_colors(selected_image,week_off,selected["rect"])
    on_month=forced_edge_colors(selected_image,month_on,selected["rect"])
    off_month=forced_edge_colors(rest_image,month_off,rest["rect"])
    # Three exact RGB pixels in each selected edge and none in its own
    # unselected edge, with the same color on independent selected labels.
    witness=sorted(c for c in on_week if on_week[c]>=3 and on_month[c]>=3 and off_week[c]==0 and off_month[c]==0)
    return {"qualified":bool(witness),"sharedSelectedOnlyColors":[{"rgb":list(c),"weekPixels":on_week[c],"monthPixels":on_month[c]} for c in witness]}


def forced_focus_witness(selected_image, focused_image, selected, focused, label):
    """Observe actual focus-only edge pixels on the same selected item,
    matching local source pixel centers without resizing either screenshot."""
    def target(frame):
        return next(value for value in frame["items"] if value["label"] == label)
    before, after = target(selected), target(focused)
    focus=focused["focus"]
    if selected["selected"] != [label] or focused["selected"] != [label] or not focus or not focus["visible"] or focus["label"] != label:
        raise ValueError("Not the same selected and keyboard-focused native item")
    if (selected["focus"] and selected["focus"]["visible"]) or any(item["active"] or item["hover"] for item in [before,after]):
        raise ValueError("Selected/focus pair is pointer or prior-focus contaminated")
    def rect(item,image):
        q=item["rect"]
        l,t,r,b=math.ceil(q["left"]),math.ceil(q["top"]),math.floor(q["right"]),math.floor(q["bottom"])
        if r-l<12 or b-t<12 or l<10 or t<10 or r+10>image.width or b+10>image.height:
            raise ValueError("Focus comparison requires an unclipped surrounding band")
        return l,t,r,b
    a=rect(before,selected_image);b=rect(after,focused_image)
    width,height=a[2]-a[0],a[3]-a[1]
    if abs(width-(b[2]-b[0]))>1 or abs(height-(b[3]-b[1]))>1:
        raise ValueError("Same native item changed size during focus comparison")
    # Four straight edge bands, excluding rounded corners and central text.
    extent=max(4,math.ceil(focus["width"]+max(0,focus["offset"])))
    if extent>7:
        raise ValueError("Focus paint extent outside qualified sampling band")
    witnesses=[]
    for axis,length in (("horizontal",width),("vertical",height)):
        for side in ("leading","trailing"):
            for distance in range(-2,extent+1):
                run=[]
                for n in range(length*3//10,length*7//10):
                    def point(r,d=distance):
                        l,t,rr,bb=r
                        if axis=="horizontal":return (l+n,t-d-1 if side=="leading" else bb+d)
                        return (l-d-1 if side=="leading" else rr+d,t+n)
                    p0,p1=point(a),point(b)
                    adjacent0=selected_image.getpixel(point(a,extent+1))
                    adjacent1=focused_image.getpixel(point(b,extent+1))
                    if any(q["left"]<=p0[0]+.5<=q["right"] and q["top"]<=p0[1]+.5<=q["bottom"] for q in before["labels"]) or any(q["left"]<=p1[0]+.5<=q["right"] and q["top"]<=p1[1]+.5<=q["bottom"] for q in after["labels"]):
                        c0=c1=None
                    else:
                        c0,c1=selected_image.getpixel(p0),focused_image.getpixel(p1)
                        # Require unchanged adjacent actual background and a
                        # focus pixel that differs from it. A shifted or
                        # globally changed background is not a focus witness.
                        if adjacent0!=adjacent1 or c1==adjacent1:c0=c1=None
                    if c0!=c1 and (not run or run[-1][1]==c1):
                        run.append((c0,c1,p0,p1))
                    else:
                        if len(run)>=3:break
                        run=[(c0,c1,p0,p1)] if c0!=c1 else []
                if len(run)>=3:
                    witnesses.append({"axis":axis,"side":side,"distance":distance,"rgb":list(run[0][1]),"pixels":len(run),"selectedStart":list(run[0][2]),"focusedStart":list(run[0][3])})
    return {"qualified":bool(witnesses),"actualFocusOnlyEdgeRuns":witnesses}
