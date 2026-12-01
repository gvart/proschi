import { useEffect, useState } from 'react';
import { ChevronDown, Minus, Plus, Power, PowerOff, Trash2, X } from 'lucide-react';
import { findTech } from '../../catalog/componentCatalog';
import { isDataStore, kindOf } from '../../dsl/kinds';
import {
  CAPACITY_FIELD,
  renameNode,
  setCapacity,
  setDescription,
  setEdgeLabel,
  setOwner,
  setReplicas,
  setSize,
  setTech,
  type CapacityPart,
} from '../../dsl/edit';
import type { CapacityOverride, Diagram, DiagramEdge, DiagramNode, InstanceSize } from '../../dsl/types';
import { getTechStackIcon } from '../../utils/iconMapping';
import { scalable } from './canvasEditState';
import TypePicker, { TypeCard } from './TypePicker';
import { eyebrow, field, iconButton } from '../Playground/ui';
import type { SystemSummary } from '../Canvas/systemSummary';
import { formatRps } from '../../sim';
import Select from '../../design/Select';

type Edit = (source: string) => string;

interface InspectorProps {
  /** The parsed document: its own types for the type picker, and the type table for the type card. */
  diagram: Diagram;
  node?: DiagramNode;
  edge?: DiagramEdge;
  /** Labels to pick for the connection (connectionLabels): its target's protocol, then those the document uses. */
  labels?: string[];
  /** The node's line in the `capacity` block, if any. */
  capacity?: CapacityOverride;
  /** The file a node or connection is declared in, when it is not this document: it is then read-only here. */
  importedFrom?: string;
  /** What the simulation says about a system box: its contract and the load it is sent. */
  system?: SystemSummary;
  /** Practice: the problem sets each component's capacity, so only a store's shards can be set here. */
  problemCapacity?: boolean;
  /** In the rail's Selection tab, rather than a card over the canvas (a phone's). */
  docked?: boolean;
  /** Changes to open the type picker (the canvas's T). */
  typeRequest?: number;
  /** The type picker closed: the canvas takes its keys back. */
  onTypeDone?: () => void;
  /** Applies a text edit to the document. */
  onEdit: (edit: Edit) => void;
  /** Deletes the node or connection from the text. */
  /** Left out for what can't be deleted here (a practice problem's own component): no button that would refuse. */
  onDelete?: () => void;
  onClose: () => void;
  /** Takes the node down in the live what-if, or brings it back up (`down`): the right-click menu's item, for touch screens. */
  onSimulateDown?: () => void;
  down?: boolean;
}

const CAPACITY_ROWS: { part: CapacityPart; label: string; unit: string; storeOnly?: boolean }[] = [
  { part: 'rate', label: 'Capacity', unit: 'rps' },
  { part: 'latency', label: 'Latency', unit: 'ms' },
  { part: 'availability', label: 'Availability', unit: '%' },
  { part: 'cost', label: 'Cost', unit: 'usd/month' },
  { part: 'shards', label: 'Shards', unit: '', storeOnly: true },
];

/**
 * The settings of the selected node or connection. Every change is a small
 * edit of the text, which stays the source of truth.
 */
export default function Inspector({ diagram, node, edge, labels = [], capacity, importedFrom, system, problemCapacity = false, docked = false, typeRequest, onTypeDone, onEdit, onDelete, onClose, onSimulateDown, down = false }: InspectorProps) {
  const nameOf = (id: string) => diagram.nodes.find((n) => n.id === id)?.name ?? id;
  const title = node ? node.name : edge ? `${nameOf(edge.source)} → ${nameOf(edge.target)}` : '';
  const readOnly = importedFrom !== undefined;
  return (
    <aside
      role="region"
      aria-label={`${title} settings`}
      className={`pointer-events-auto flex w-full flex-col bg-surface ${docked ? 'h-full' : 'max-h-full rounded-sm border-bw-1 border-ink shadow-brutal-md'}`}
    >
      <div className="flex items-center gap-2 border-b border-ink/15 py-1 pl-3 pr-1">
        <h2 className="min-w-0 flex-1 truncate text-sm font-bold text-ink">{title}</h2>
        {onSimulateDown && (
          <button type="button" aria-label={down ? `Bring ${title} back up` : `Simulate ${title} down`} aria-pressed={down} title={down ? 'Bring back up' : 'Simulate down'} onClick={onSimulateDown} className={iconButton}>
            {down ? <Power size={16} /> : <PowerOff size={16} />}
          </button>
        )}
        {onDelete && (
          <button
            type="button"
            aria-label={`Delete ${title}`}
            title="Delete"
            onClick={onDelete}
            className={`${iconButton} text-red-700 dark:text-red-300`}
          >
            <Trash2 size={16} />
          </button>
        )}
        <button type="button" aria-label="Close settings" onClick={onClose} className={iconButton}>
          <X size={16} />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {readOnly && <p className="text-xs text-muted">Declared in {importedFrom}; edit it there.</p>}
        {node && node.kind === 'system' ? (
          <SystemFields node={node} system={system} readOnly={readOnly} onEdit={onEdit} />
        ) : (
          node && (
            <NodeFields node={node} diagram={diagram} capacity={capacity} readOnly={readOnly} problemCapacity={problemCapacity} typeRequest={typeRequest} onTypeDone={onTypeDone} onEdit={onEdit} />
          )
        )}
        {edge && <EdgeLabelField edge={edge} labels={labels} disabled={readOnly || /[{[<]/.test(edge.label ?? '')} onEdit={onEdit} />}
      </div>
    </aside>
  );
}

/** A connection's label: typed, or picked from its target type's protocol and the labels the document already uses. */
function EdgeLabelField({ edge, labels, disabled, onEdit }: { edge: DiagramEdge; labels: string[]; disabled: boolean; onEdit: (edit: Edit) => void }) {
  const write = (label: string) => onEdit((src) => setEdgeLabel(src, edge.id, label || null));
  return (
    <div>
      <TextField label="Label or protocol" value={edge.label ?? ''} placeholder="e.g. HTTPS, gRPC, reads" disabled={disabled} onCommit={write} />
      {!disabled && labels.length > 0 && (
        <div role="group" aria-label="Suggested labels" className="mt-1.5 flex flex-wrap gap-1">
          {labels.map((label) => (
            <button
              key={label}
              type="button"
              onClick={() => write(label)}
              className="rounded-sm border border-ink/30 bg-paper px-1.5 py-0.5 font-mono text-xs text-ink hover:border-ink hover:bg-ink/10"
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function NodeFields({
  node,
  diagram,
  capacity,
  readOnly,
  problemCapacity,
  typeRequest,
  onTypeDone,
  onEdit,
}: {
  node: DiagramNode;
  diagram: Diagram;
  capacity?: CapacityOverride;
  readOnly: boolean;
  problemCapacity: boolean;
  typeRequest?: number;
  onTypeDone?: () => void;
  onEdit: (edit: Edit) => void;
}) {
  const id = node.id;
  // Clients, notes and groups have no capacity to set.
  const simulated = scalable(node);
  const store = isDataStore(kindOf(node));
  const replicas = node.replicas ?? 1;
  return (
    <>
      <p className="font-mono text-xs text-muted">id: {id}</p>
      <TextField
        label="Name"
        value={node.name}
        disabled={readOnly}
        onCommit={(name) => {
          if (!name) return false;
          onEdit((src) => renameNode(src, id, name));
        }}
      />
      {node.kind !== 'group' && <TypeField node={node} diagram={diagram} readOnly={readOnly} request={typeRequest} onDone={onTypeDone} onEdit={onEdit} />}
      {simulated && (
        <div>
          <span className={eyebrow}>Replicas</span>
          <div className="mt-1 flex items-center gap-1">
            <button type="button" aria-label="Fewer replicas" disabled={readOnly || replicas <= 1} onClick={() => onEdit((src) => setReplicas(src, id, replicas - 1))} className={iconButton}>
              <Minus size={16} />
            </button>
            <span aria-live="polite" className="w-10 text-center font-mono text-sm tabular-nums">
              x{replicas}
            </span>
            <button type="button" aria-label="More replicas" disabled={readOnly} onClick={() => onEdit((src) => setReplicas(src, id, replicas + 1))} className={iconButton}>
              <Plus size={16} />
            </button>
          </div>
        </div>
      )}
      {node.resolvedType && <TypeCard type={node.resolvedType} diagram={diagram} />}
      <TextField label="Owner team" value={node.ownerTeam ?? ''} placeholder="e.g. payments" disabled={readOnly} onCommit={(team) => onEdit((src) => setOwner(src, id, team || null))} />
      <TextField label="Description" value={node.description ?? ''} disabled={readOnly} onCommit={(text) => onEdit((src) => setDescription(src, id, text || null))} />
      {simulated && problemCapacity && store && (
        <fieldset className="space-y-2 border-t border-ink/15 pt-3">
          <legend className={eyebrow}>Capacity</legend>
          <p className="text-xs text-muted">The problem sets what each component can take; how many shards a store is split into is yours.</p>
          <TextField
            label="Shards"
            inputMode="decimal"
            value={typeof capacity?.shards === 'number' ? String(capacity.shards) : ''}
            disabled={readOnly}
            onCommit={(text) => {
              const value = text === '' ? null : Number(text);
              if (value !== null && !(value >= 1)) return false;
              onEdit((src) => setCapacity(src, id, 'shards', value));
            }}
          />
        </fieldset>
      )}
      {simulated && !problemCapacity && (
        <fieldset className="space-y-2 border-t border-ink/15 pt-3">
          <legend className={eyebrow}>Capacity per replica</legend>
          <p className="text-xs text-muted">Leave empty for the tech's defaults.</p>
          <label className="block">
            <span className={eyebrow}>Instance size</span>
            <Select
              size="sm"
              value={capacity?.size ?? 'S'}
              disabled={readOnly}
              onChange={(v) => onEdit((src) => setSize(src, id, v === 'S' ? null : (v as InstanceSize)))}
              options={[
                { value: 'S', label: "S (the tech's defaults)" },
                { value: 'M', label: 'M: ×2 capacity, ×1.8 cost' },
                { value: 'L', label: 'L: ×4 capacity, ×3.5 cost' },
              ]}
              className="mt-1 w-full"
            />
          </label>
          {CAPACITY_ROWS.filter((r) => !r.storeOnly || store).map((row) => {
            const current = capacity?.[CAPACITY_FIELD[row.part]];
            return (
              <TextField
                key={row.part}
                label={row.label}
                unit={row.unit}
                inputMode="decimal"
                value={typeof current === 'number' ? String(current) : ''}
                disabled={readOnly || (row.part === 'rate' && (capacity?.readRps !== undefined || capacity?.writeRps !== undefined))}
                onCommit={(text) => {
                  const value = text === '' ? null : Number(text.replace(/[,_\s]/g, ''));
                  if (value !== null && !(value >= 0)) return false;
                  onEdit((src) => setCapacity(src, id, row.part, value));
                }}
              />
            );
          })}
        </fieldset>
      )}
    </>
  );
}

/** The component's type: a button that opens the type picker. */
function TypeField({ node, diagram, readOnly, request, onDone, onEdit }: { node: DiagramNode; diagram: Diagram; readOnly: boolean; request?: number; onDone?: () => void; onEdit: (edit: Edit) => void }) {
  // A request (T) opens it in the same render as the field, not an effect's pass later: the search takes the focus
  // before the keys typed straight after T (the first time, the settings take a while to draw).
  const [open, setOpen] = useState(!!request);
  const [asked, setAsked] = useState(request);
  if (request !== asked) {
    setAsked(request);
    if (request) setOpen(true);
  }
  const type = node.resolvedType;
  const name = type?.name ?? (node.techStack === 'Rectangle' ? '' : node.techStack);
  const icon = type?.icon ?? node.techStack;
  return (
    <div>
      <span className={eyebrow}>Type</span>
      <div className="mt-1">
        {open && !readOnly ? (
          <TypePicker
            // Each T a fresh one: it takes the focus again, and the letters typed after that T.
            key={asked}
            types={diagram.types ?? []}
            current={name}
            onPick={(tech) => onEdit((src) => setTech(src, node.id, tech))}
            onClose={() => {
              setOpen(false);
              onDone?.();
            }}
          />
        ) : (
          <button
            type="button"
            aria-label={`Type: ${name || 'none'}. Change type`}
            disabled={readOnly}
            onClick={() => setOpen(true)}
            className={`${field} flex w-full items-center gap-2 text-left hover:bg-ink/5`}
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center [&_svg]:h-4 [&_svg]:w-4">{getTechStackIcon(icon, findTech(icon)?.type ?? node.type)}</span>
            <span className="min-w-0 flex-1 truncate">{name || 'None'}</span>
            <ChevronDown size={14} className="shrink-0 text-muted" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
}

/** A system box: its name, and what its team promises and what it is sent (its own settings are in its block in the text). */
function SystemFields({ node, system: s, readOnly, onEdit }: { node: DiagramNode; system?: SystemSummary; readOnly: boolean; onEdit: (edit: Edit) => void }) {
  return (
    <>
      <p className="font-mono text-xs text-muted">
        system: {node.id}
        {node.ownerTeam ? ` · @${node.ownerTeam}` : ''}
      </p>
      <TextField
        label="Name"
        value={node.name}
        disabled={readOnly}
        onCommit={(name) => {
          if (!name) return false;
          onEdit((src) => renameNode(src, node.id, name));
        }}
      />
      {s && (
        <section aria-label="Contract" className="space-y-2 border-t border-ink/15 pt-3 text-sm">
          <p>
            <span className={eyebrow}>Status</span>{' '}
            <span className={`font-bold ${s.status === 'over' ? 'text-red-700 dark:text-red-300' : s.status === 'hot' ? 'text-amber-800 dark:text-amber-200' : 'text-ink'}`}>{s.label}</span>
          </p>
          <p className="text-xs text-muted">{s.linked ? `Design: ${s.file ?? 'linked'}` : s.stub ? 'Declared, no design linked: its capacity { … } is the contract.' : 'Declared, no design linked and no capacity: not simulated.'}</p>
          {s.promise && (
            <p>
              <span className={eyebrow}>Promise</span> <span className="font-mono text-xs">{s.promise}</span>
            </p>
          )}
          {s.ports.length > 0 && (
            <ul className="space-y-1">
              {s.ports.map((p) => (
                <li key={p.id} className="font-mono text-xs">
                  <span className="font-bold">→ {p.id}</span>
                  {p.useCase ? ` "${p.useCase}"` : ''}: {formatRps(p.sentRps)} sent, takes {Number.isFinite(p.limitRps) ? `${formatRps(p.limitRps)} more` : 'any load'}
                </li>
              ))}
            </ul>
          )}
          {s.warnings.map((w) => (
            <p key={w} className="rounded-sm bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
              {w}
            </p>
          ))}
          {s.hint && <p className="text-xs font-bold text-ink">{s.hint}</p>}
        </section>
      )}
    </>
  );
}

interface TextFieldProps {
  label: string;
  value: string;
  unit?: string;
  placeholder?: string;
  inputMode?: 'decimal';
  disabled?: boolean;
  /** Called on Enter or blur with a changed value; returning false rejects it. */
  onCommit: (value: string) => void | false;
}

/** An input that keeps its own text while typing and writes it on Enter or blur. */
function TextField({ label, value, unit, placeholder, inputMode, disabled, onCommit }: TextFieldProps) {
  const [text, setText] = useState(value);
  const [invalid, setInvalid] = useState(false);
  /** Typed in since `value` came: the browser's own undo and redo are the field's then, even back at `value`. */
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    setText(value);
    setInvalid(false);
    setTouched(false);
  }, [value]);
  const commit = () => {
    const clean = text.trim();
    if (clean === value) return;
    const ok = onCommit(clean) !== false;
    setInvalid(!ok);
  };
  return (
    <label className="block">
      <span className={eyebrow}>{label}</span>
      <span className="mt-1 flex items-center gap-1.5">
        <input
          value={text}
          inputMode={inputMode}
          placeholder={placeholder}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          // Nothing typed since it was written: Ctrl/Cmd+Z here is the diagram's (historyKey).
          data-unedited={!touched || undefined}
          onChange={(e) => {
            setText(e.target.value);
            setTouched(true);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit();
            if (e.key !== 'Escape') return;
            // First what was typed goes; then the field is left, for the canvas's keys.
            e.preventDefault();
            if (text !== value) {
              setText(value);
              setTouched(false);
            }
            else [...document.querySelectorAll<HTMLElement>('[data-canvas-focus]')].find((el) => el.getClientRects().length > 0)?.focus({ preventScroll: true });
          }}
          className={`${field} w-full min-w-0 aria-[invalid]:border-fail`}
        />
        {unit && <span className="shrink-0 text-xs text-muted">{unit}</span>}
      </span>
    </label>
  );
}
