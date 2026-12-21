import React,{useLayoutEffect,useRef} from 'react';

import {citationGroup} from '../electron/writing-citations.mjs';
import {parseInlineRuns} from '../electron/writing-richtext.mjs';

const TOKEN=new RegExp(citationGroup+String.raw`|\{\{fig:[^{}]+\}\}`,'g');
const SYMBOLS=['α','β','γ','μ','±','≤','≥','×','°C'];

// Stable identifiers stay in the manuscript; only their human-readable labels
// enter the editable DOM. Treat each label as one indivisible object.
export function editorText(root){
  function read(node){
    if(node.nodeType===Node.TEXT_NODE)return node.nodeValue||'';
    if(node.nodeType!==Node.ELEMENT_NODE)return '';
    if(node.dataset?.writingToken)return node.dataset.writingToken;
    if(node.tagName==='BR')return '\n';
    let inner='';
    for(const child of node.childNodes){
      const block=child.nodeType===Node.ELEMENT_NODE&&['DIV','P'].includes(child.tagName);
      if(block&&inner&&!inner.endsWith('\n'))inner+='\n';
      inner+=read(child);
    }
    if(!inner)return '';
    if(node.tagName==='STRONG'||node.tagName==='B')return '**'+inner+'**';
    if(node.tagName==='EM'||node.tagName==='I')return '*'+inner+'*';
    if(node.tagName==='SUP')return '^'+inner+'^';
    if(node.tagName==='SUB')return '~'+inner+'~';
    return inner;
  }
  return read(root).replace(/\u00a0/g,' ');
}

function appendFormattedText(fragment,text){
  for(const run of parseInlineRuns(text)){
    if(run.bold){
      const el=document.createElement('strong');el.textContent=run.text;fragment.append(el);
    }else if(run.italics){
      const el=document.createElement('em');el.textContent=run.text;fragment.append(el);
    }else if(run.superScript){
      const el=document.createElement('sup');el.textContent=run.text;fragment.append(el);
    }else if(run.subScript){
      const el=document.createElement('sub');el.textContent=run.text;fragment.append(el);
    }else{
      fragment.append(document.createTextNode(run.text));
    }
  }
}

export function ManuscriptEditor({value,onChange,onFocus,label,render,readOnly=false}){
  const ref=useRef(null),composing=useRef(false);
  useLayoutEffect(()=>{
    const root=ref.current;if(!root||composing.current)return;
    if(editorText(root)!==value){
      const fragment=document.createDocumentFragment();let last=0;
      for(const match of value.matchAll(TOKEN)){
        appendFormattedText(fragment,value.slice(last,match.index));
        const span=document.createElement('span');span.className='w-inline-reference';span.contentEditable='false';
        span.dataset.writingToken=match[0];span.textContent=render(match[0]);span.title='图件或引文对象；编号随稿件自动更新';fragment.append(span);
        last=match.index+match[0].length;
      }
      appendFormattedText(fragment,value.slice(last));
      root.replaceChildren(fragment);
    }else for(const span of root.querySelectorAll('[data-writing-token]')){
      const text=render(span.dataset.writingToken);if(span.textContent!==text)span.textContent=text;
    }
  },[value,render]);

  const changed=()=>{if(ref.current&&!composing.current)onChange(editorText(ref.current));};

  const insertPlainText=(text)=>{
    const root=ref.current;
    if(!root||readOnly)return;
    root.focus();
    const sel=window.getSelection();
    if(sel&&sel.rangeCount&&root.contains(sel.anchorNode)){
      const range=sel.getRangeAt(0);
      range.deleteContents();
      const node=document.createTextNode(text);
      range.insertNode(node);
      range.setStartAfter(node);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      changed();
    }else{
      onChange(value+text);
    }
  };

  const wrapSelection=(tagName)=>{
    const root=ref.current;
    if(!root||readOnly)return;
    root.focus();
    const sel=window.getSelection();
    if(!sel||!sel.rangeCount||!root.contains(sel.anchorNode))return;
    const range=sel.getRangeAt(0);
    if(range.collapsed)return;
    const text=range.toString();
    if(!text.trim())return;
    // Toggle off if already wrapped in the exact same inline tag.
    let ancestor=range.commonAncestorContainer;
    if(ancestor.nodeType===Node.TEXT_NODE)ancestor=ancestor.parentElement;
    if(ancestor&&ancestor!==root&&ancestor.tagName===tagName){
      const plain=document.createTextNode(ancestor.textContent||'');
      ancestor.replaceWith(plain);
      const next=document.createRange();
      next.selectNodeContents(plain);
      sel.removeAllRanges();
      sel.addRange(next);
      changed();
      return;
    }
    const wrapper=document.createElement(tagName.toLowerCase());
    wrapper.textContent=text;
    range.deleteContents();
    range.insertNode(wrapper);
    const next=document.createRange();
    next.setStartAfter(wrapper);
    next.collapse(true);
    sel.removeAllRanges();
    sel.addRange(next);
    changed();
  };

  const onKeyDown=(e)=>{
    if(readOnly||!(e.ctrlKey||e.metaKey))return;
    const key=e.key.toLowerCase();
    if(key==='i'){e.preventDefault();wrapSelection('EM');}
    else if(key==='b'){e.preventDefault();wrapSelection('STRONG');}
    else if(key==='.'){e.preventDefault();wrapSelection('SUP');}
    else if(key===','){e.preventDefault();wrapSelection('SUB');}
  };

  return <div className="w-editor-shell">
    {!readOnly&&<div className="w-format-bar" role="toolbar" aria-label="学术排版工具">
      <button type="button" title="斜体（Ctrl+I，适用于基因名 / in vitro / P 值）" onMouseDown={e=>{e.preventDefault();wrapSelection('EM');}}><em>I</em></button>
      <button type="button" title="粗体（Ctrl+B）" onMouseDown={e=>{e.preventDefault();wrapSelection('STRONG');}}><strong>B</strong></button>
      <button type="button" title="上标（Ctrl+.，如 10⁶ / CD8⁺）" onMouseDown={e=>{e.preventDefault();wrapSelection('SUP');}}>x<sup>2</sup></button>
      <button type="button" title="下标（Ctrl+,，如 H₂O / CO₂）" onMouseDown={e=>{e.preventDefault();wrapSelection('SUB');}}>x<sub>2</sub></button>
      <span className="w-format-sep" aria-hidden="true"/>
      {SYMBOLS.map(sym=><button key={sym} type="button" className="w-symbol-btn" title={'插入符号 '+sym} onMouseDown={e=>{e.preventDefault();insertPlainText(sym);}}>{sym}</button>)}
    </div>}
    <div ref={ref} className="w-manuscript-editor" role="textbox" aria-multiline="true" aria-label={label}
      contentEditable={!readOnly} aria-readonly={readOnly} suppressContentEditableWarning spellCheck data-placeholder="在此撰写英文正文。选中段落后，在右侧与 AI 协作。"
      onFocus={onFocus} onInput={changed} onKeyDown={onKeyDown}
      onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;changed();}}
      onPaste={e=>{e.preventDefault();insertPlainText(e.clipboardData.getData('text/plain'));}}/>
  </div>;
}
