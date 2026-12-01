# Visual editor UX (temporary — delete in the final PR)

Goal: the Visual mode's architecture canvas is intuitive for a first-time
user; reviewed every iteration until a UX reviewer gives 10/10.
Branch `feat/visual-editor-ux`. Loop prompt: `/loop /smart-build Improve the UX…`.

## Product owner decisions

1. Right-click menus on the empty canvas, a component, a connection and a
   multi-selection (all four).
2. Multi-select: shift/cmd-click, box select, group copy/paste/duplicate/
   delete/drag. (The editor's DiagramView has it; practice's EditableCanvas
   is single-select: bring it to parity.)
3. First-time guidance: small contextual dismissible hints, no tour.
4. Touch: long-press opens the same menu.

## Two canvases

- Editor: `Playground/DiagramView.tsx` (React Flow selection state).
- Practice: `Diagram/EditableCanvas.tsx` (own `Selected`, single).
- Shared: `CanvasEditing.tsx` (CanvasMenu), `canvasEditState.ts`, `useCanvasEdits.ts`.
- One user action = one `onChange`/`onEdit` (group edits compose one string).

## Work items

- [x] R0 baseline UX review
- [x] Menu infra: item list model, arrows/Home/End, Shift+F10 / ContextMenu key, focus back to canvas
- [x] Pane menu (Add component here → pinned `pos`, Paste, Select all, Fit, Lay out again, Find)
- [x] Component menu additions (Change type, Add connected, Copy, Replicas ±, Open in Flows)
- [x] Connection menu (Edit label, Reverse, Insert component between)
- [x] Multi-selection menu (Copy, Duplicate, Delete, Connect all to…)
- [x] Practice canvas multi-select parity
- [x] Long-press on touch
- [x] Contextual hints (menu hint; the editor tour's Visual canvas step dropped, PO: "Replace it with hints")
- [x] R1 fixes: undo/redo keep the selection, T opens on the current type, connection settings show names,
      command bar runs nothing until typed, click-away from the menu keeps the selection, no text selection on drag
- [ ] Review rounds until 10/10
- [ ] Docs sections 1–4, 6, 7 + `updated:`; ShortcutsDialog; full checks; PR, merge, deploy

## Review log

- R0: 4/10. Top bar dead zone; focus to body after Escape / menu / Cmd+D; menu not keyboard-usable; pane and
  multi menus missing; shift-click replaced the selection; console: nodeTypes warning + ResizeObserver loop.
- R1 (commit 1): fixed dead zone, Escape focus, menu keyboard + Shift+F10, 4 menus, shift-click, partial box,
  Ctrl+A, practice multi-select. Behaviour changes to tell the PO: Ctrl+A on the canvas selects all
  components; dragging a practice node selects it (as in the editor); "Add component here" pins (`pos`).
- R1 (commits 2–3): 5/10. Code review fixed (Escape bubble phase, import rules, partial delete). Behaviour change to
  tell the PO: deleting a selection that includes imported items deletes the document's own and keeps the rest.
- R1 open items (from ux-r1's fix list), still to triage against R2: layout stability with pinned nodes; auto-fit
  shrinking (min zoom, fit only on load/ask/off-screen); multi-selection inspector ("N components selected" + group
  actions, toolbar "3 components, 2 connections"); practice parity (?, duplicate selects all copies, hint strip,
  canvas width with inspector); code output placement + reveal selected line; fit after mode switch; paste at the
  right-click point; Shift+C "Connect to…"; phone (tap targets, double load control); 1024 (toast over toolbar,
  diagrams list collapse); ResizeObserver loop.
