"""A clearly labelled synthetic PDF for deterministic end-to-end checks."""
from pathlib import Path
import pymupdf as fitz
from PIL import Image,ImageDraw

out=Path(__file__).parent/'output';out.mkdir(exist_ok=True)
doc=fitz.open()
for n in (1,2):
 p=doc.new_page(width=612,height=792)
 if n==1:
  p.insert_text((48,55),'Figure reading workflow validation',fontsize=22,color=(.15,.3,.2))
  p.insert_text((48,80),'PaperDesk Test Authors | 2026 | Synthetic software test document',fontsize=10)
 p.insert_text((48,115 if n==1 else 55),f'TEST FIXTURE - NOT A SCIENTIFIC PUBLICATION - page {n}',fontsize=10)
 p.insert_textbox(fitz.Rect(48,140 if n==1 else 85,564,240 if n==1 else 190), 'This synthetic document tests local PDF import, vector figure extraction, notes, and report export. The values and diagrams are illustrative and are not research findings. Figure '+str(n)+' contains two panels with test data. DOI: 10.0000/paperdesk-test', fontsize=11)
 top=250 if n==1 else 210
 p.draw_rect(fitz.Rect(48,top,564,top+270),color=(.8,.85,.8),fill=(.98,.99,.97))
 p.insert_text((65,top+27),'A',fontsize=15);p.insert_text((322,top+27),'B',fontsize=15)
 p.insert_text((80,top+55),'Illustrative response',fontsize=11);p.insert_text((340,top+55),'Illustrative comparison',fontsize=11)
 for x,h,c in [(90,75,(.6,.75,.64)),(145,130,(.35,.6,.46)),(200,165,(.18,.4,.3)),(355,70,(.8,.68,.43)),(410,120,(.66,.53,.29)),(465,155,(.5,.38,.16))]:
  p.draw_rect(fitz.Rect(x,top+225-h,x+32,top+225),fill=c,color=c)
 p.draw_line((75,top+225),(260,top+225),color=(.3,.4,.3));p.draw_line((340,top+225),(525,top+225),color=(.3,.4,.3))
 p.insert_textbox(fitz.Rect(48,top+285,564,top+365),f'Figure {n}. Synthetic test figure. (A) Example bar chart. (B) Example comparison. These panels contain illustrative values only. This caption is used to verify Figure number, image cropping and PDF page references.',fontsize=10)
 p.insert_text((48,740),f'PaperDesk validation fixture | Page {n}',fontsize=9)
doc.set_metadata({'title':'Figure reading workflow validation','author':'PaperDesk Test Authors'})
doc.save(out/'fixture.pdf')
icon=Image.new('RGBA',(256,256),(0,0,0,0));d=ImageDraw.Draw(icon)
d.rounded_rectangle((5,5,251,251),radius=58,fill='#24634f')
d.rounded_rectangle((52,59,124,193),radius=10,fill='#f3f6ee');d.rounded_rectangle((132,59,204,193),radius=10,fill='#e3eddc')
d.line((128,65,128,200),fill='#91b19b',width=6)
for y in (91,115,139):
 d.line((69,y,107,y),fill='#86a891',width=5);d.line((149,y,187,y),fill='#86a891',width=5)
Path('assets').mkdir(exist_ok=True)
icon.save('assets/icon.ico',sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])
icon.save('assets/icon.png')
print(out/'fixture.pdf')
