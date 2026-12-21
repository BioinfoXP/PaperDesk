// Figure IDs are stable across reordering; panel labels are kept with the ID.
export function figureReference(id, panels = '') {
  const value=String(panels).trim().toUpperCase().replace(/[–—]/g,'-').replace(/\s+/g,'');
  if(value&&!/^[A-Z](?:-[A-Z])?(?:,[A-Z](?:-[A-Z])?)*$/.test(value))throw Error('子图标签应为 A、A-C 或 A,C 等格式');
  return '{{fig:'+id+(value?'|'+value:'')+'}}';
}
export function parseFigureReference(body) {
  const [id,panels,...rest]=String(body).split('|');
  if(!id||rest.length||panels==='')throw Error('图件引用格式无效');
  const token=figureReference(id,panels||'');
  return {id,panels:panels?token.slice(token.indexOf('|')+1,-2):''};
}
export function renderFigureReferences(text, figures, missing='[REMOVED FIGURE]') {
  return String(text).replace(/\{\{fig:([^}]+)\}\}/g,(_match,body)=>{
    try {const {id,panels}=parseFigureReference(body),figure=figures[id];
      if(!figure)return missing;
      const label=figure.replace(/^Figure S(?=\d)/,'Supplementary Figure S');
      return label+(panels?panels.replace(/-/g,'–'): '');
    } catch {return '[INVALID FIGURE REFERENCE]';}
  });
}
