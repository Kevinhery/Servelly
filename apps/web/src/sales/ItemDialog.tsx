import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  formatMoney,
  type CatalogResponse,
  type Combo,
  type Product,
  type ProductItemInput,
  type ComboItemInput,
} from '@restokasa/shared';
import { Modal, primaryBtn, inputCls } from '../catalog/ui';

const choiceBtn =
  'min-h-14 rounded-xl border-2 border-stone-300 px-4 text-lg font-medium aria-pressed:border-orange-700 aria-pressed:bg-orange-700 aria-pressed:text-white dark:border-stone-600';

/** Étape de service (F2.7) et commentaire libre pour la cuisine (F2.6). */
function CourseAndComment({
  course,
  setCourse,
  comment,
  setComment,
}: {
  course: number;
  setCourse: (c: number) => void;
  comment: string;
  setComment: (c: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-lg font-semibold">{t('order.course')}</legend>
        <div className="flex flex-wrap gap-2">
          {[1, 2, 3].map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={course === c}
              className={choiceBtn}
              onClick={() => setCourse(c)}
            >
              {t(`order.courses.${c}`)}
            </button>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 text-lg font-semibold">
        {t('order.comment')}
        <input
          className={inputCls}
          maxLength={200}
          placeholder={t('order.commentHint')}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          data-testid="item-comment"
        />
      </label>
    </>
  );
}

/** F2.5 / F2.6 — choix de la variante, des suppléments (cuisson…) et commentaire. */
export function ProductDialog({
  catalog,
  product,
  locale,
  onAdd,
  onClose,
}: {
  catalog: CatalogResponse;
  product: Product;
  locale: string;
  onAdd: (item: ProductItemInput) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const variants = catalog.variants.filter((v) => v.productId === product.id);
  const groups = catalog.productModifierGroups
    .filter((l) => l.productId === product.id)
    .map((l) => catalog.modifierGroups.find((g) => g.id === l.groupId))
    .filter((g) => g !== undefined);
  const [variantId, setVariantId] = useState<string | null>(variants[0]?.id ?? null);
  const [mods, setMods] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [course, setCourse] = useState(1);
  const [comment, setComment] = useState('');

  const toggle = (groupId: string, modId: string, max: number | null) => {
    setMods((current) => {
      if (current.includes(modId)) return current.filter((m) => m !== modId);
      const inGroup = catalog.modifiers.filter((m) => m.groupId === groupId).map((m) => m.id);
      const chosen = current.filter((m) => inGroup.includes(m));
      // Choix unique : on remplace ; sinon on ajoute dans la limite du maximum
      if (max === 1) return [...current.filter((m) => !inGroup.includes(m)), modId];
      if (max !== null && chosen.length >= max) return current;
      return [...current, modId];
    });
  };

  const missing = groups.filter(
    (g) =>
      catalog.modifiers.filter((m) => m.groupId === g.id && mods.includes(m.id)).length <
      g.minSelect,
  );

  return (
    <Modal title={product.name} onClose={onClose}>
      <div className="flex flex-col gap-5" data-testid="product-dialog">
        {variants.length > 0 && (
          <fieldset>
            <legend className="mb-2 text-lg font-semibold">{t('catalog.variant')}</legend>
            <div className="flex flex-wrap gap-2">
              {variants.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  aria-pressed={variantId === v.id}
                  className={choiceBtn}
                  onClick={() => setVariantId(v.id)}
                >
                  {v.name} · {formatMoney(v.price, product.currency, locale)}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {groups.map((g) => (
          <fieldset key={g.id}>
            <legend className="mb-2 text-lg font-semibold">
              {g.name}
              {g.minSelect > 0 && (
                <span className="ml-2 text-base text-red-700 dark:text-red-400">
                  {t('order.required')}
                </span>
              )}
            </legend>
            <div className="flex flex-wrap gap-2">
              {catalog.modifiers
                .filter((m) => m.groupId === g.id)
                .map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={mods.includes(m.id)}
                    className={choiceBtn}
                    data-testid={`modifier-${m.name}`}
                    onClick={() => toggle(g.id, m.id, g.maxSelect)}
                  >
                    {m.name}
                    {m.price > 0 && ` +${formatMoney(m.price, m.currency, locale)}`}
                  </button>
                ))}
            </div>
          </fieldset>
        ))}
        <CourseAndComment
          course={course}
          setCourse={setCourse}
          comment={comment}
          setComment={setComment}
        />
        <div className="flex items-center gap-3">
          <button
            type="button"
            className={choiceBtn}
            aria-label="−"
            onClick={() => setQuantity(Math.max(1, quantity - 1))}
          >
            −
          </button>
          <span className="min-w-10 text-center text-2xl font-bold" data-testid="item-quantity">
            {quantity}
          </span>
          <button
            type="button"
            className={choiceBtn}
            aria-label="+"
            onClick={() => setQuantity(Math.min(99, quantity + 1))}
          >
            +
          </button>
          <button
            type="button"
            className={`${primaryBtn} flex-1`}
            disabled={missing.length > 0}
            data-testid="item-add"
            onClick={() =>
              onAdd({
                productId: product.id,
                variantId,
                quantity,
                modifierIds: mods,
                comment: comment.trim() || null,
                course,
              })
            }
          >
            {missing.length > 0
              ? t('order.chooseFirst', { group: missing[0]?.name })
              : t('order.add')}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** F7.3 — composition d'une formule : un choix par étape. */
export function ComboDialog({
  catalog,
  combo,
  locale,
  onAdd,
  onClose,
}: {
  catalog: CatalogResponse;
  combo: Combo;
  locale: string;
  onAdd: (item: ComboItemInput) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const slots = catalog.comboSlots.filter((s) => s.comboId === combo.id);
  const [picked, setPicked] = useState<string[]>([]);
  const [course, setCourse] = useState(1);
  const [comment, setComment] = useState('');
  const productOf = (productId: string) => catalog.products.find((p) => p.id === productId);

  const toggle = (slotId: string, choiceId: string, max: number) => {
    const inSlot = catalog.comboChoices.filter((c) => c.slotId === slotId).map((c) => c.id);
    setPicked((current) => {
      if (current.includes(choiceId)) return current.filter((c) => c !== choiceId);
      if (max === 1) return [...current.filter((c) => !inSlot.includes(c)), choiceId];
      if (current.filter((c) => inSlot.includes(c)).length >= max) return current;
      return [...current, choiceId];
    });
  };
  const incomplete = slots.filter(
    (s) =>
      catalog.comboChoices.filter((c) => c.slotId === s.id && picked.includes(c.id)).length <
      s.minSelect,
  );

  return (
    <Modal
      title={`${combo.name} · ${formatMoney(combo.price, combo.currency, locale)}`}
      onClose={onClose}
    >
      <div className="flex flex-col gap-5" data-testid="combo-dialog">
        {slots.map((s) => (
          <fieldset key={s.id}>
            <legend className="mb-2 text-lg font-semibold">{s.name}</legend>
            <div className="flex flex-wrap gap-2">
              {catalog.comboChoices
                .filter((c) => c.slotId === s.id)
                .map((c) => {
                  const p = productOf(c.productId);
                  if (!p) return null;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={picked.includes(c.id)}
                      disabled={!p.available}
                      className={`${choiceBtn} disabled:line-through disabled:opacity-40`}
                      data-testid={`choice-${p.name}`}
                      onClick={() => toggle(s.id, c.id, s.maxSelect)}
                    >
                      {p.name}
                      {c.supplement > 0 && ` +${formatMoney(c.supplement, combo.currency, locale)}`}
                    </button>
                  );
                })}
            </div>
          </fieldset>
        ))}
        <CourseAndComment
          course={course}
          setCourse={setCourse}
          comment={comment}
          setComment={setComment}
        />
        <button
          type="button"
          className={primaryBtn}
          disabled={incomplete.length > 0}
          data-testid="combo-add-item"
          onClick={() =>
            onAdd({
              comboId: combo.id,
              quantity: 1,
              choiceIds: picked,
              comment: comment.trim() || null,
              course,
            })
          }
        >
          {incomplete.length > 0
            ? t('order.chooseFirst', { group: incomplete[0]?.name })
            : t('order.add')}
        </button>
      </div>
    </Modal>
  );
}
