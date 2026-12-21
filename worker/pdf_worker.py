"""Local PDF parsing, figure crops and page rendering. No network access."""
import sys, json, re, os, unicodedata
from pathlib import Path
import pymupdf as fitz
import xml.etree.ElementTree as ET
from collections import OrderedDict
DOC_CACHE=OrderedDict()
def open_cached(path):
    key=(path,os.stat(path).st_mtime_ns)
    if key in DOC_CACHE:
        DOC_CACHE.move_to_end(key)
        return DOC_CACHE[key]
    for old in list(DOC_CACHE):
        if old[0]==path:DOC_CACHE.pop(old).close()
    doc=fitz.open(path);DOC_CACHE[key]=doc
    while len(DOC_CACHE)>3:DOC_CACHE.popitem(last=False)[1].close()
    return doc

if hasattr(sys.stdin, 'reconfigure'): sys.stdin.reconfigure(encoding='utf-8')
if hasattr(sys.stdout, 'reconfigure'): sys.stdout.reconfigure(encoding='utf-8')

CAPTION = re.compile(
    r'^\s*(?:'
    r'(Extended\s+Data\s+(?:Figure|Fig\.?|Table))|'
    r'(Supplement(?:ary|al)\s+(?:Figure|Fig\.?|Table))|'
    r'(Figure|Fig\.?|Scheme|Table)|'
    r'(附图|附表|图|表)'
    r')[\s\u00a0]*([S]?\d+)[\s.:：|–—-]',
    re.I,
)

def normalize_caption_label(m):
    ext, supp, base, zh, num = m.groups()
    num_up = num.upper()
    if ext:
        kind = 'Extended Data Table' if 'table' in ext.lower() else 'Extended Data Figure'
        return f'{kind} {num_up}', kind.lower()
    if supp:
        kind = 'Supplementary Table' if 'table' in supp.lower() else 'Supplementary Figure'
        return f'{kind} {num_up}', kind.lower()
    if zh:
        return f'{zh} {num_up}', zh
    b = base.lower()
    if b.startswith('tab'):
        return f'Table {num_up}', 'table'
    if b.startswith('sch'):
        return f'Scheme {num_up}', 'scheme'
    return f'Figure {num_up}', 'figure'

def extract_best_doi(text):
    candidates = [m.group(0).rstrip('.,;)') for m in re.finditer(r'10\.\d{4,9}/[^\s<>"\]]+', text[:24000])]
    if not candidates:
        return ''
    # Deprioritize funder registry / repository DOIs when an article DOI is present.
    non_funder = [d for d in candidates if not d.startswith(('10.13039/', '10.17605/'))]
    return (non_funder or candidates)[0]

def extract_best_year(text, metadata):
    head = text[:7000]
    for pat in (
        r'(?:published|accepted|available\s+online|copyright|©|\(c\))[^\n]{0,40}\b(20\d{2}|19\d{2})\b',
        r'\b(?:19|20)\d{2}\s*[;,]',
        r'\((20\d{2}|19\d{2})\)',
    ):
        m = re.search(pat, head, re.I)
        if m:
            y = re.search(r'(20\d{2}|19\d{2})', m.group(0))
            if y:
                return y.group(1)
    for k in ('creationDate', 'modDate'):
        val = str(metadata.get(k) or '')
        m = re.search(r'D:(20\d{2}|19\d{2})', val)
        if m:
            return m.group(1)
    m = re.search(r'\b(20\d{2}|19\d{2})\b', head)
    return m.group(1) if m else ''

def extract_title(first, page_height):
    lines=[l for b in first['blocks'] for l in b.get('lines',[]) if abs(l.get('dir',(1,0))[0])>.95 and l['bbox'][1]<page_height*.5]
    spans=[s for line in lines for s in line['spans'] if s['text'].strip()]
    maxsize=max((s['size'] for s in spans),default=0)
    selected=[]
    for line in lines:
        pieces=[s for s in line['spans'] if s['size']>=maxsize-.8]
        if not any(s['text'].strip() for s in pieces): continue
        pieces.sort(key=lambda s:s['bbox'][0])
        text=''; previous=None
        for s in pieces:
            value=s['text']
            if previous is not None and not text.endswith((' ','\t')) and not value.startswith((' ','\t')) and s['bbox'][0]-previous>maxsize*.16: text+=' '
            text+=value;previous=s['bbox'][2]
        selected.append((line['bbox'][1],line['bbox'][0],text.strip()))
    title=unicodedata.normalize('NFKC',' '.join(t for _,_,t in sorted(selected)))
    return re.sub(r'\s+',' ',title).strip(),spans,maxsize

def save_image(page, rect, target, scale=2.0):
    rect = fitz.Rect(rect) & page.rect
    if rect.width < 5 or rect.height < 5:
        raise ValueError('框选区域太小')
    max_dim = max(rect.width * scale, rect.height * scale)
    if max_dim > 3400:
        scale = scale * (3400.0 / max_dim)
    page.get_pixmap(matrix=fitz.Matrix(scale,scale), clip=rect, alpha=False).save(str(target))

def extract(path, out):
    out=Path(out); out.mkdir(parents=True,exist_ok=True)
    doc=fitz.open(path)
    try:
        if doc.needs_pass: raise ValueError('PDF 已加密，请先解除密码保护再导入')
        if len(doc)>2000: raise ValueError('PDF 超过 2000 页，请分割后导入')
        pages=[]; figures=[]; seen=set()
        first=doc[0].get_text('dict') if len(doc) else {'blocks':[]}
        title,_,maxsize=extract_title(first,doc[0].rect.height) if len(doc) else ('',[],0)
        spans=[s for b in first['blocks'] for l in b.get('lines',[]) if abs(l.get('dir',(1,0))[0])>.95 for s in l['spans'] if s['text'].strip()]
        title_spans=sorted([s for s in spans if s['bbox'][1]<doc[0].rect.height*.5],key=lambda s:-s['size']) if spans else []
        metadata=doc.metadata or {}
        for num,page in enumerate(doc):
            blocks=page.get_text('blocks',sort=True)
            text=page.get_text(sort=True)
            pages.append({'page':num+1,'text':text,'width':page.rect.width,'height':page.rect.height})
            visual=[]
            for im in page.get_image_info():
                r=fitz.Rect(im['bbox'])
                if r.width>25 and r.height>25: visual.append(r)
            for d in page.get_drawings():
                r=fitz.Rect(d['rect'])
                if r.width>3 and r.height>3 and r.get_area()>35 and r.get_area()<page.rect.get_area()*.9: visual.append(r)
            caps=[]
            for b in blocks:
                if b[6]!=0: continue
                m=CAPTION.match(b[4])
                if not m: continue
                label_text, kind = normalize_caption_label(m)
                caps.append((b, label_text, kind))
            for b,label_text,kind in caps:
                dedup_key = label_text.lower()
                if dedup_key in seen: continue
                cap=fitz.Rect(b[:4]); w=page.rect.width; h=page.rect.height
                centered=abs((cap.x0+cap.x1)/2-w/2)<w*.08 and cap.x0>w*.18 and cap.x1<w*.82
                full=cap.width>w*.57 or (cap.x0<w*.2 and cap.x1>w*.7) or centered or any(r.x0<w*.35 and r.x1>w*.65 and r.y1<=cap.y0+7 and r.y1>max(20,cap.y0-h*.68) for r in visual)
                left=20 if full or cap.x0<w*.45 else w/2
                right=w-20 if full or cap.x0>w*.45 else w/2
                is_table = 'table' in kind or kind in ('表', '附表')
                previous=max([fitz.Rect(cb[:4]).y1 for cb,_,_ in caps if cb[3]<cap.y0 and cb[0]<right and cb[2]>left]+[25])
                following=min([fitz.Rect(cb[:4]).y0 for cb,_,_ in caps if cb[1]>cap.y1 and cb[0]<right and cb[2]>left]+[h-20])
                above_opts=[r for r in visual if r.y1<=cap.y0+7 and r.y1>max(20,cap.y0-h*.68) and r.x0>=left-12 and r.x1<=right+12 and r.y0>previous]
                below_opts=[r for r in visual if r.y0>=cap.y1-7 and r.y0<min(h-20,cap.y1+h*.68) and r.x0>=left-12 and r.x1<=right+12 and r.y1<following]
                options = (below_opts or above_opts) if is_table else above_opts
                placed_below = False
                if is_table and below_opts:
                    placed_below = True
                elif not is_table and not options and below_opts and cap.y0 < h*.35:
                    options = below_opts
                    placed_below = True
                reviewed=bool(options)
                if options:
                    union=fitz.Rect(options[0])
                    for r in options[1:]: union|=r
                    if placed_below:
                        crop=fitz.Rect(left, max(cap.y1, union.y0-12), right, min(following, union.y1+24))
                    else:
                        crop=fitz.Rect(left, max(previous, union.y0-36), right, min(cap.y0, union.y1+18))
                else:
                    if is_table:
                        crop=fitz.Rect(left, min(h-30, cap.y1+2), right, min(following, cap.y1+h*.40))
                    else:
                        crop=fitz.Rect(left, max(previous, cap.y0-h*.40), right, max(previous+10, cap.y0-3))
                if crop.height<15: crop=fitz.Rect(left,25,right,max(45,cap.y0))
                figure_page=page
                figure_page_number=num+1
                # A caption at the top of a page may describe a figure on the
                # previous page. Switch only for an unambiguous, large image and
                # retain the caption's own page separately.
                if not is_table and num>0 and cap.y0<h*.20 and (not reviewed or crop.height<h*.12):
                    prior=doc[num-1];pw=prior.rect.width;ph=prior.rect.height
                    prior_caps=[x for x in prior.get_text('blocks') if x[6]==0 and CAPTION.match(x[4])]
                    big=[fitz.Rect(x['bbox']) for x in prior.get_image_info() if fitz.Rect(x['bbox']).width>pw*.40 and ph*.20<fitz.Rect(x['bbox']).height<ph*.88 and fitz.Rect(x['bbox']).y0<ph*.22 and fitz.Rect(x['bbox']).width<pw*.95]
                    if len(big)==1 and not prior_caps:
                        r=big[0];figure_page=prior;figure_page_number=num
                        crop=fitz.Rect(max(0,r.x0-12),max(0,r.y0-12),min(pw,r.x1+12),min(ph,r.y1+12))
                        w,h=pw,ph;reviewed=True
                name=f'figure-{len(figures)+1}.png'
                save_image(figure_page,crop,out/name)
                figures.append({'id':f'fig-{len(figures)+1}','label':label_text,'page':figure_page_number,'captionPage':num+1,'caption':b[4].strip(),'image':name,'crop':[crop.x0/w,crop.y0/h,crop.x1/w,crop.y1/h], 'needsReview':not reviewed,'summary':None,'note':'','favorite':False,'status':'idle','error':''})
                seen.add(dedup_key)
        text='\n'.join(p['text'] for p in pages)
        doi=extract_best_doi(text)
        year=extract_best_year(text, metadata)
        authors=metadata.get('author','')
        if not authors and spans:
            after=[s['text'] for s in spans if title_spans and s['bbox'][1]>max(x['bbox'][3] for x in title_spans if x['size']>=maxsize-.8) and s['bbox'][1]<doc[0].rect.height*.32 and s['size']>8]
            authors=' '.join(after)[:400]
        result={'title':(title or metadata.get('title') or Path(path).stem)[:600],'authors':authors,'year':year, 'doi':doi, 'pageCount':len(doc),'scanned':len(text.strip())<100,'pages':pages,'figures':figures}
        (out/'extracted.json').write_text(json.dumps(result,ensure_ascii=False),encoding='utf-8')
        return result
    finally:
        doc.close()

HIGHLIGHT_COLORS = {
    'yellow': ((1.0, 0.92, 0.23), 0.44),
    'green':  ((0.40, 0.92, 0.56), 0.38),
    'blue':   ((0.45, 0.78, 1.0),  0.38),
    'red':    ((1.0, 0.56, 0.62),  0.40),
}

def _norm_token(s):
    return re.sub(r'[^a-z0-9\u4e00-\u9fff]+', '', s.lower())

def _match_word_span(words, p_tokens, q_tokens):
    n = len(p_tokens)
    if len(q_tokens) < 2 or not n:
        return None
    if len(q_tokens) <= 6:
        k = len(q_tokens)
        for i in range(n - k + 1):
            if p_tokens[i:i+k] == q_tokens:
                return (i, i + k - 1)
        return None
    best = None
    for k in (5, 4, 3, 2):
        if len(q_tokens) < k * 2:
            continue
        head = q_tokens[:k]
        tail = q_tokens[-k:]
        starts = [i for i in range(n - k + 1) if p_tokens[i:i+k] == head]
        ends = [j + k - 1 for j in range(n - k + 1) if p_tokens[j:j+k] == tail]
        for s in starts:
            for e in ends:
                if e >= s and (e - s) <= max(len(q_tokens) * 2 + 25, 40):
                    span = e - s
                    if best is None or abs(span - len(q_tokens)) < abs((best[1] - best[0]) - len(q_tokens)):
                        best = (s, e)
        if best is not None:
            return best
    return None

def _words_to_line_rects(words, s, e):
    lines = {}
    order = []
    for w in words[s:e+1]:
        key = (w[5], w[6])
        r = fitz.Rect(w[0], w[1], w[2], w[3])
        if key not in lines:
            lines[key] = r
            order.append(key)
        else:
            lines[key] |= r
    return [lines[k] for k in order]

def _find_highlight_quads(page, quote):
    clean = re.sub(r'([A-Za-z])-\s*\r?\n\s*([A-Za-z])', r'\1\2', str(quote or ''))
    clean = re.sub(r'\s+', ' ', clean).strip()
    if not clean:
        return []
    words = page.get_text('words')
    p_tokens = [_norm_token(w[4]) for w in words]
    # 1. Full quote word-anchor alignment (handles multi-line paragraphs, superscripts, italics & hyphens).
    q_tokens = [t for t in (_norm_token(w) for w in re.split(r'\s+', clean)) if t]
    span = _match_word_span(words, p_tokens, q_tokens)
    if span is not None:
        return _words_to_line_rects(words, span[0], span[1])
    # 2. Direct PyMuPDF search fallback (single words, short phrases, Chinese text)
    hits = page.search_for(clean, quads=True)
    if hits:
        return hits
    # 3. Sentence / clause fallback (handles cross-page selections or rare end-of-quote OCR drift)
    out = []
    chunks = [c.strip() for c in re.split(r'(?<=[.!?。；;])\s+|[\r\n]+', clean) if len(c.strip()) >= 8]
    for chunk in chunks:
        ct = [t for t in (_norm_token(w) for w in re.split(r'\s+', chunk)) if t]
        cspan = _match_word_span(words, p_tokens, ct)
        if cspan is not None:
            out.extend(_words_to_line_rects(words, cspan[0], cspan[1]))
        else:
            out.extend(page.search_for(chunk, quads=True))
    return out

def apply_highlights(src_path, out_path, annotations):
    doc = fitz.open(src_path)
    applied = 0
    try:
        for ann in annotations or []:
            quote = str(ann.get('quote') or '').strip()
            if not quote:
                continue
            page_num = int(ann.get('page') or 1)
            rgb, opacity = HIGHLIGHT_COLORS.get(ann.get('color') or 'yellow', HIGHLIGHT_COLORS['yellow'])
            candidate_pages = [page_num] if 1 <= page_num <= len(doc) else []
            for delta in (-1, 1):
                p = page_num + delta
                if 1 <= p <= len(doc) and p not in candidate_pages:
                    candidate_pages.append(p)
            quads = []
            target_page = None
            for pno in candidate_pages:
                pg = doc[pno - 1]
                q = _find_highlight_quads(pg, quote)
                if q:
                    quads = q
                    target_page = pg
                    break
            if quads and target_page is not None:
                annot = target_page.add_highlight_annot(quads)
                annot.set_colors(stroke=rgb)
                annot.set_opacity(opacity)
                if ann.get('comment'):
                    annot.set_info(content=str(ann.get('comment'))[:1000])
                annot.update()
                applied += 1
        target = Path(out_path)
        temporary = target.with_suffix('.tmp.pdf')
        doc.save(str(temporary), garbage=0, deflate=False)
        doc.close()
        doc = None
        temporary.replace(target)
    finally:
        if doc is not None:
            doc.close()
    return {'ok': True, 'applied': applied}

def run(req):
    op=req['op']
    if op=='ping':
        return {'ok':True}
    elif op=='writing_preview':
        if Path(req['path']).suffix.lower()=='.webp':
            from PIL import Image
            with Image.open(req['path']) as image:
                image.thumbnail((2400,2400))
                image.convert('RGBA').save(req['out'],'PNG')
            return {'text':'','pages':1}
        doc=fitz.open(req['path'])
        try:
            if doc.needs_pass: raise ValueError('资料已加密，请先解除密码')
            page=doc[0]
            scale=min(2.5,2400/max(page.rect.width,page.rect.height))
            page.get_pixmap(matrix=fitz.Matrix(scale,scale),alpha=False).save(req['out'])
            text='\n'.join(f'[Page {i+1}]\n'+doc[i].get_text() for i in range(min(len(doc),200)))[:200000]
            result={'text':text,'pages':len(doc)}
        finally: doc.close()
    elif op=='extract': result=extract(req['path'],req['out'])
    elif op=='highlight':
        result=apply_highlights(req['path'],req['out'],req.get('annotations') or [])
    elif op=='release':
        for key in list(DOC_CACHE):
            if key[0]==req['path']:DOC_CACHE.pop(key).close()
        result={'ok':True}
    elif op in ('page','crop','figure_svg'):
        doc=open_cached(req['path']); page=doc[int(req['page'])-1]
        if op=='page': rect=page.rect
        else:
            x0,y0,x1,y1=req['rect']; w,h=page.rect.width,page.rect.height
            if not(0<=x0<x1<=1 and 0<=y0<y1<=1): raise ValueError('无效的框选区域')
            rect=fitz.Rect(x0*w,y0*h,x1*w,y1*h)
        if op=='figure_svg':
            # Preserve original raster samples and vector paths instead of rasterizing a huge PNG.
            root=ET.fromstring(page.get_svg_image(text_as_path=True))
            root.set('viewBox',f'{rect.x0} {rect.y0} {rect.width} {rect.height}')
            root.set('width',str(rect.width));root.set('height',str(rect.height))
            target=Path(req['out']);temporary=target.with_suffix('.tmp')
            ET.ElementTree(root).write(temporary,encoding='utf-8',xml_declaration=True)
            temporary.replace(target)
        else: save_image(page,rect,req['out'],req.get('scale',2))
        result={'ok':True}
    else: raise ValueError('不支持的操作')
    return result

def respond(req):
    try: result={'ok':True,'result':run(req)}
    except Exception as ex: result={'ok':False,'error':str(ex)}
    result['requestId']=req.get('requestId')
    print(json.dumps(result,ensure_ascii=False),flush=True)

if __name__=='__main__':
    try:
        if '--serve' in sys.argv:
            for line in sys.stdin:
                if line.strip():respond(json.loads(line))
        else:respond(json.loads(sys.stdin.read()))
    except Exception as ex:
        print(json.dumps({'ok':False,'error':str(ex)},ensure_ascii=False)); sys.exit(1)
