import { useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PLAN_HEIGHT,
  PLAN_WIDTH,
  type DiningTable,
  type FloorResponse,
  type TableInput,
} from '@restokasa/shared';
import { dangerBtn, Field, inputCls, primaryBtn, useErrorText } from '../catalog/ui';
import { useTableMutation } from './api';

const SHAPES = ['square', 'round', 'rect'] as const;

function toInput(t: DiningTable): TableInput {
  const { zoneId, name, x, y, width, height, shape, capacity } = t;
  return { zoneId, name, x, y, width, height, shape, capacity };
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Forme et position d'une table sur le plateau (en % pour s'adapter à l'écran). */
export function tableStyle(t: Pick<DiningTable, 'x' | 'y' | 'width' | 'height'>) {
  return {
    left: `${(t.x / PLAN_WIDTH) * 100}%`,
    top: `${(t.y / PLAN_HEIGHT) * 100}%`,
    width: `${(t.width / PLAN_WIDTH) * 100}%`,
    height: `${(t.height / PLAN_HEIGHT) * 100}%`,
  };
}

/**
 * F2.1 — éditeur du plan de salle : glisser-déposer des tables, forme,
 * capacité. Chaque déplacement est enregistré (et tracé) au relâchement.
 */
export function FloorEditor({ floor, zoneId }: { floor: FloorResponse; zoneId: string }) {
  const { t } = useTranslation();
  const errorText = useErrorText();
  const { save, remove } = useTableMutation();
  const board = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    id: string;
    dx: number;
    dy: number;
    x: number;
    y: number;
  } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const tables = floor.tables.filter((tb) => tb.zoneId === zoneId);
  const current = tables.find((tb) => tb.id === selected) ?? null;

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    }
  };

  /** Position du pointeur en unités de plan */
  const planPoint = (e: PointerEvent) => {
    const rect = board.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: ((e.clientX - rect.left) / rect.width) * PLAN_WIDTH,
      y: ((e.clientY - rect.top) / rect.height) * PLAN_HEIGHT,
    };
  };

  const onDown = (e: PointerEvent<HTMLButtonElement>, tb: DiningTable) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = planPoint(e);
    setSelected(tb.id);
    setDrag({ id: tb.id, dx: p.x - tb.x, dy: p.y - tb.y, x: tb.x, y: tb.y });
  };

  const onMove = (e: PointerEvent, tb: DiningTable) => {
    if (drag?.id !== tb.id) return;
    const p = planPoint(e);
    // Aimantation sur une grille de 10 unités
    const x = clamp(Math.round((p.x - drag.dx) / 10) * 10, 0, PLAN_WIDTH - tb.width);
    const y = clamp(Math.round((p.y - drag.dy) / 10) * 10, 0, PLAN_HEIGHT - tb.height);
    setDrag({ ...drag, x, y });
  };

  const onUp = (tb: DiningTable) => {
    if (drag?.id !== tb.id) return;
    const { x, y } = drag;
    setDrag(null);
    if (x !== tb.x || y !== tb.y)
      void run(() => save.mutateAsync({ id: tb.id, body: { ...toInput(tb), x, y } }));
  };

  const addTable = () => {
    const used = new Set(floor.tables.map((tb) => tb.name));
    let n = floor.tables.length + 1;
    while (used.has(String(n))) n++;
    void run(() =>
      save.mutateAsync({
        body: { zoneId, name: String(n), x: 20, y: 20, shape: 'square', capacity: 4 },
      }),
    );
  };

  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      <div className="flex-1">
        <div
          ref={board}
          data-testid="floor-board"
          className="relative w-full touch-none select-none rounded-2xl border-2 border-dashed border-stone-400 bg-stone-100 dark:bg-stone-800"
          style={{ aspectRatio: `${PLAN_WIDTH} / ${PLAN_HEIGHT}` }}
        >
          {tables.map((tb) => {
            const pos = drag?.id === tb.id ? { ...tb, x: drag.x, y: drag.y } : tb;
            return (
              <button
                key={tb.id}
                type="button"
                data-testid={`edit-table-${tb.name}`}
                aria-pressed={selected === tb.id}
                className={`absolute flex cursor-grab flex-col items-center justify-center border-2 border-stone-600 bg-white text-lg font-bold shadow active:cursor-grabbing aria-pressed:border-orange-600 aria-pressed:ring-4 aria-pressed:ring-orange-300 dark:bg-stone-700 ${
                  tb.shape === 'round' ? 'rounded-full' : 'rounded-xl'
                }`}
                style={tableStyle(pos)}
                onPointerDown={(e) => onDown(e, tb)}
                onPointerMove={(e) => onMove(e, tb)}
                onPointerUp={() => onUp(tb)}
              >
                <span>{tb.name}</span>
                <span className="text-xs font-normal opacity-70">
                  {t('floor.seats', { count: tb.capacity })}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-base opacity-70">{t('floor.dragHelp')}</p>
      </div>
      <aside className="flex w-full flex-col gap-3 lg:w-72">
        <button type="button" className={primaryBtn} onClick={addTable} data-testid="add-table">
          + {t('floor.addTable')}
        </button>
        {current && (
          <TablePanel
            key={current.id}
            table={current}
            onSave={(body) => run(() => save.mutateAsync({ id: current.id, body }))}
            onDelete={() =>
              run(async () => {
                await remove.mutateAsync(current.id);
                setSelected(null);
              })
            }
          />
        )}
        {error && (
          <p role="alert" className="text-lg text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
      </aside>
    </div>
  );
}

function TablePanel({
  table,
  onSave,
  onDelete,
}: {
  table: DiningTable;
  onSave: (body: TableInput) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    name: table.name,
    shape: table.shape,
    capacity: String(table.capacity),
  });
  return (
    <form
      className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm dark:bg-stone-800"
      data-testid="table-panel"
      onSubmit={(e) => {
        e.preventDefault();
        const width =
          form.shape === 'rect' ? Math.max(table.width, 180) : Math.min(table.width, 110);
        onSave({
          ...toInput(table),
          name: form.name,
          shape: form.shape,
          capacity: Number(form.capacity) || 1,
          width,
          x: Math.min(table.x, PLAN_WIDTH - width),
        });
      }}
    >
      <Field label={t('floor.tableName')}>
        <input
          className={inputCls}
          required
          maxLength={20}
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          data-testid="table-name"
        />
      </Field>
      <Field label={t('floor.shape')}>
        <div className="flex gap-2">
          {SHAPES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={form.shape === s}
              className="min-h-12 flex-1 rounded-lg border-2 border-stone-400 aria-pressed:border-orange-700 aria-pressed:bg-orange-700 aria-pressed:text-white"
              onClick={() => setForm({ ...form, shape: s })}
            >
              {t(`floor.shapes.${s}`)}
            </button>
          ))}
        </div>
      </Field>
      <Field label={t('floor.capacity')}>
        <input
          className={inputCls}
          inputMode="numeric"
          value={form.capacity}
          onChange={(e) => setForm({ ...form, capacity: e.target.value })}
          data-testid="table-capacity"
        />
      </Field>
      <button type="submit" className={primaryBtn} data-testid="table-save">
        {t('catalog.save')}
      </button>
      <button type="button" className={dangerBtn} onClick={onDelete}>
        {t('catalog.delete')}
      </button>
    </form>
  );
}
