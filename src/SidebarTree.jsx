import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./folder-actions.css";
import {
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Folder,
  Search,
  X,
  MoreHorizontal,
  SquarePen,
  Plus,
  Settings,
} from "lucide-react";
export function SidebarTree({
  folders,
  selected,
  onSelect,
  onRename,
  onManage,
  onNewChild,
  onDropDocs,
}) {
  const [menu, setMenu] = useState(null),
    [dragOver, setDragOver] = useState(""),
    menuRef = useRef(null),
    opener = useRef(null);
  const openMenu = (e, path) => {
    e.preventDefault();
    opener.current = e.currentTarget;
    const r = e.currentTarget.getBoundingClientRect();
    setMenu({
      path,
      x: Math.max(
        8,
        Math.min(
          window.innerWidth - 220,
          e.type === "contextmenu" ? e.clientX : r.right - 205,
        ),
      ),
      y: Math.max(
        8,
        Math.min(
          window.innerHeight - 185,
          e.type === "contextmenu" ? e.clientY : r.bottom + 4,
        ),
      ),
    });
  };
  useEffect(() => {
    if (!menu) return;
    const close = (e) => {
        if (!menuRef.current?.contains(e.target)) setMenu(null);
      },
      dismiss = () => setMenu(null),
      frame = requestAnimationFrame(() =>
        menuRef.current?.querySelector("[role=menuitem]")?.focus(),
      );
    document.addEventListener("pointerdown", close);
    window.addEventListener("resize", dismiss);
    window.addEventListener("scroll", dismiss, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointerdown", close);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("scroll", dismiss, true);
    };
  }, [menu]);
  useEffect(() => setMenu(null), [folders]);
  const [closed, setClosed] = useState(() => {
      try {
        return (
          JSON.parse(localStorage.getItem("paperdesk-closed-folders")) || []
        );
      } catch {
        return [];
      }
    }),
    [query, setQuery] = useState("");
  const root = useRef(null);
  useEffect(() => {
    try {
      localStorage.setItem("paperdesk-closed-folders", JSON.stringify(closed));
    } catch {}
  }, [closed]);
  useEffect(() => {
    if (!selected) return;
    setClosed((values) => values.filter((p) => !selected.startsWith(p + "/")));
    const frame = requestAnimationFrame(() =>
      root.current
        ?.querySelector('[aria-current="page"]')
        ?.scrollIntoView({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [selected]);
  const toggle = (path) =>
    setClosed((values) =>
      values.includes(path)
        ? values.filter((p) => p !== path)
        : [...values, path],
    );
  const filtered = folders.filter((f) =>
    query
      ? f.folder.toLowerCase().includes(query.toLowerCase())
      : !closed.some((p) => f.folder.startsWith(p + "/")),
  );
  return (
    <div className="folder-tree" ref={root}>
      {folders.length > 8 && (
        <div className="folder-search">
          <Search size={14} />
          <input
            aria-label="筛选分类"
            placeholder="筛选分类…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button title="清除分类筛选" onClick={() => setQuery("")}>
              <X size={13} />
            </button>
          )}
        </div>
      )}
      <nav aria-label="文献分类">
        {filtered.map((f) => {
          const children = folders.some((c) =>
              c.folder.startsWith(f.folder + "/"),
            ),
            active = selected === f.folder,
            open = !closed.includes(f.folder);
          return (
            <div
              className={
                "folder-tree-row " +
                (active ? "active " : "") +
                (dragOver === f.folder ? "drag-over" : "")
              }
              key={f.folder}
              style={{ "--folder-depth": Math.min(f.depth || 0, 5) }}
              onDragOver={(e) => {
                if (
                  onDropDocs &&
                  e.dataTransfer.types.includes("application/x-paperdesk-docs")
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = "move";
                  if (dragOver !== f.folder) setDragOver(f.folder);
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setDragOver("");
              }}
              onDrop={(e) => {
                if (
                  !onDropDocs ||
                  !e.dataTransfer.types.includes("application/x-paperdesk-docs")
                )
                  return;
                e.preventDefault();
                e.stopPropagation();
                setDragOver("");
                try {
                  const ids = JSON.parse(
                    e.dataTransfer.getData("application/x-paperdesk-docs") || "[]",
                  );
                  if (Array.isArray(ids) && ids.length)
                    onDropDocs(f.folder, ids);
                } catch {}
              }}
              onContextMenu={(e) => openMenu(e, f.folder)}
              onKeyDown={(e) => {
                if (e.key === "F2") {
                  e.preventDefault();
                  onRename(f.folder);
                }
                if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))
                  openMenu(e, f.folder);
              }}
            >
              {children && !query ? (
                <button
                  className="folder-expander"
                  title={(open ? "折叠 " : "展开 ") + f.folder}
                  aria-label={(open ? "折叠 " : "展开 ") + f.folder}
                  aria-expanded={open}
                  onClick={() => toggle(f.folder)}
                >
                  {open ? (
                    <ChevronDown size={14} />
                  ) : (
                    <ChevronRight size={14} />
                  )}
                </button>
              ) : (
                <span className="folder-expander-placeholder" />
              )}
              <button
                className="folder-select"
                title={f.folder}
                aria-label={f.folder}
                aria-current={active ? "page" : undefined}
                onClick={() => onSelect(f.folder)}
              >
                {active ? <FolderOpen size={16} /> : <Folder size={16} />}
                <span className="folder-name">
                  {f.name || f.folder}
                  {query && f.depth > 0 && (
                    <small>
                      {f.folder.slice(0, f.folder.lastIndexOf("/"))}
                    </small>
                  )}
                </span>
                <span className="folder-count">{f.n}</span>
              </button>
              <button
                className="folder-actions-button"
                title={"分类操作：" + f.folder}
                aria-label={"分类操作：" + f.folder}
                aria-haspopup="menu"
                aria-expanded={menu?.path === f.folder}
                onClick={(e) => openMenu(e, f.folder)}
              >
                <MoreHorizontal size={16} />
              </button>
            </div>
          );
        })}
      </nav>
      {!folders.length && <p className="nav-hint">新建分类，按课题整理文献</p>}
      {query && !filtered.length && <p className="nav-hint">没有匹配的分类</p>}
      {menu &&
        createPortal(
          <div
            ref={menuRef}
            className="folder-context-menu"
            role="menu"
            aria-label="分类操作"
            style={{ left: menu.x, top: menu.y }}
            onKeyDown={(e) => {
              const buttons = [
                  ...menuRef.current.querySelectorAll("[role=menuitem]"),
                ],
                index = buttons.indexOf(document.activeElement);
              if (e.key === "Escape") {
                e.stopPropagation();
                setMenu(null);
                opener.current?.focus();
              }
              if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
                e.preventDefault();
                buttons[
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? buttons.length - 1
                      : (index +
                          (e.key === "ArrowDown" ? 1 : -1) +
                          buttons.length) %
                        buttons.length
                ]?.focus();
              }
            }}
          >
            <div className="folder-menu-title" title={menu.path}>
              {menu.path}
            </div>
            <button
              role="menuitem"
              onClick={() => {
                onRename(menu.path);
                setMenu(null);
              }}
            >
              <SquarePen size={15} />
              重命名<kbd>F2</kbd>
            </button>
            <button
              role="menuitem"
              onClick={() => {
                onNewChild(menu.path);
                setMenu(null);
              }}
            >
              <Plus size={15} />
              新建子分类
            </button>
            <button
              role="menuitem"
              onClick={() => {
                onManage(menu.path);
                setMenu(null);
              }}
            >
              <Settings size={15} />
              移动或管理分类
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
