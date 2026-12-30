"""Strict receipt geometry, local focus raster and PNG inventory policy."""
import hashlib
import math
from pathlib import Path

from PIL import Image

BOX_KEYS=("left","top","right","bottom")

def box(rect,width,height,minwidth=1,minheight=1):
    vals=[rect[k] for k in BOX_KEYS]
    assert all(math.isfinite(v) for v in vals),rect
    l,t,r,b=vals
    assert 0<=l<r<=width and 0<=t<b<=height and r-l>=minwidth and b-t>=minheight,rect
    assert abs(rect.get("width",r-l)-(r-l))<=.001 and abs(rect.get("height",b-t)-(b-t))<=.001,rect
    return l,t,r,b

def exact_crop(rects,width,height):
    """Keep entire actual content. No intersection/clamping to hide overflow."""
    bounds=[box(rect,width,height) for rect in rects]
    result=(math.floor(min(v[0] for v in bounds)),math.floor(min(v[1] for v in bounds)),
      math.ceil(max(v[2] for v in bounds)),math.ceil(max(v[3] for v in bounds)))
    assert 0<=result[0]<result[2]<=width and 0<=result[1]<result[3]<=height
    return result

def same_rect(a,b,tolerance=.25):
    return all(abs(a[k]-b[k])<=tolerance for k in BOX_KEYS)

def paint_geometry(paint):
    """Stable canvas identity/geometry, excluding its intentionally live pixels."""
    if paint is None:return None
    return {key:paint[key] for key in ("width","height","expectedWidth","expectedHeight","rect")}

def stable_snapshot(a,b,*,rect_keys,state_keys):
    """Both sides of the real screenshot must be the exact same admitted state."""
    return all(k in a and k in b and a[k]==b[k] for k in state_keys) and all(same_rect(a[k],b[k]) for k in rect_keys)

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def png_dimensions(path):
    with Image.open(path) as image:
        assert image.format=="PNG",str(path)
        dimensions=image.size
        image.verify()
    return dimensions

def verify_png_inventory(root,expected,hashes):
    """Exact required inventory, bytes and dimensions. Diagnostics stay separate."""
    actual={p.name for p in root.iterdir() if p.is_file() and p.suffix.lower()==".png" and not p.name.startswith("diagnostic-")}
    assert actual==set(expected),(sorted(actual-set(expected)),sorted(set(expected)-actual))
    assert set(hashes)==set(expected),(set(hashes),set(expected))
    for name,dimensions in expected.items():
        path=root/name
        assert png_dimensions(path)==tuple(dimensions),name
        assert sha(path)==hashes[name],name

def verify_ordinary_lab_order(order):
    """Check the real ordinary Lab relation without assuming adjacent cards.

    The async action study is a legitimate sibling between Playback controls
    and the native Input sample. Preserve that source order while allowing
    unrelated siblings to remain in the Lab.
    """
    expected={"directChild":True,"outsideSamples":True,"uniqueStudy":True,
              "onePlaybackControls":True,"playbackBefore":True,
              "oneSelectionControls":True,"selectionAfter":True}
    assert order==expected,order

def focus_edge_witness(before,after,old,new,scroll_before,scroll_after):
    """Unscaled exact local edge pixels, contiguous visible difference, static
    adjacent backing. A caret, shifted page or unrelated dispersed pixels cannot
    qualify. This does not establish complete glyph contrast or accessibility."""
    if before.size!=after.size or not same_rect(old,new,.01) or scroll_before!=scroll_after:
        return {"qualified":False,"reason":"exact host/viewport geometry or scroll changed"}
    width,height=before.size
    box(old,width,height)
    start=math.ceil(old["left"]+old["width"]*.25)
    end=math.floor(old["right"]-old["width"]*.25)
    lines=[];adjacent=[]
    for edge,sign in (("top",-1),("bottom",1)):
        y=round(old[edge])
        outside=y+sign*8
        if not 0<=outside<height:continue
        backing=[max(abs(a-b) for a,b in zip(before.getpixel((x,outside)),after.getpixel((x,outside)))) for x in range(start,end)]
        stable=bool(backing) and sum(v<=3 for v in backing)>=.9*len(backing)
        adjacent.append({"edge":edge,"y":outside,"stable":stable,"pixels":len(backing),"changed":sum(v>3 for v in backing)})
        for offset in (-2,0,2):
            row=y+offset
            if not 0<=row<height:continue
            current=longest=0;first=None;best=None
            for x in range(start,end):
                old_pixel,new_pixel=before.getpixel((x,row)),after.getpixel((x,row))
                old_back,new_back=before.getpixel((x,outside)),after.getpixel((x,outside))
                delta=max(abs(a-b) for a,b in zip(old_pixel,new_pixel))
                distinct=max(abs(a-b) for a,b in zip(new_pixel,new_back))
                local_backing_stable=max(abs(a-b) for a,b in zip(old_back,new_back))<=3
                # A disappearing border changes pixels, but the new focus
                # pixels must themselves stand out from unchanged backing.
                if delta>=12 and distinct>=12 and local_backing_stable:
                    if current==0:first=x
                    current+=1
                    if current>longest:longest=current;best=[first,x]
                else:current=0
            lines.append({"edge":edge,"y":row,"longestContiguous":longest,"range":best,"adjacentStable":stable})
    return {"qualified":any(row["adjacentStable"] and row["longestContiguous"]>=8 for row in lines),"lines":lines,"adjacent":adjacent}

def verify_lab_view_receipt(case,origin,choice,effective):
    """Current operator's actual mount/Appearance/Tab evidence, not a claim
    that the isolated scene is the ordinary Lab's original raster."""
    for isolated,key in ((False,"ordinaryLab"),(True,"isolatedLab")):
        mount=case[key]
        assert mount["url"]==origin+"/prism-controls-lab.html"+("?study=input" if isolated else "")
        assert mount["study"]==("input" if isolated else None)
        assert mount["mainCount"]==mount["studyCount"]==1
        assert mount["emailNative"] and mount["submitNative"] and mount["clearNative"]
        assert mount["selectCount"]==(2 if isolated else 6)
        assert mount["otherSamples"]==([0,0,0] if isolated else [1,1,1])
        if isolated:assert mount["directChildren"]==3
        else:verify_ordinary_lab_order(mount["ordinaryOrder"])
    expected={"current":True,"choice":choice,"selectedTheme":choice,"selectedTier":"full",
              "requestedTier":"full","effectiveTier":effective,"effectiveToken":effective}
    captures=case["captures"]
    for receipt in captures.values():
        assert receipt["native"]["appearance"]==expected and receipt["after"]["appearance"]==expected
    empty=captures["original-empty"]["native"]
    focus=captures["keyboard-focus"]["native"]
    entry=case["nativeTabEntry"]
    assert empty["owner"] and entry["owner"] and focus["owner"]
    assert not empty["focused"] and entry["focused"] and entry["focusVisible"] and focus["focused"] and focus["focusVisible"]
    assert empty["scroll"]==entry["scroll"]==focus["scroll"]
    assert same_rect(empty["form"],entry["form"],.01) and same_rect(empty["form"],focus["form"],.01)
    assert entry["appearance"]==expected
