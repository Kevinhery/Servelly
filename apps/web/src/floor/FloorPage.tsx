import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useCan } from '../auth/store';
import { secondaryBtn } from '../catalog/ui';
import { useFloor } from './api';
import { FloorEditor } from './FloorEditor';
import { FloorService } from './FloorService';

/** Plan de salle : service (E3-2) et modification (E3-1, droit settings.manage). */
export function FloorPage() {
  const { t } = useTranslation();
  const can = useCan();
  const { data: floor, isPending, isError } = useFloor();
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const zone = floor?.zones.find((z) => z.id === zoneId) ?? floor?.zones[0];

  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-semibold">
          {editing ? t('floor.editTitle') : t('floor.title')}
        </h2>
        <div className="flex gap-2">
          {can('settings.manage') && (
            <button
              type="button"
              className={secondaryBtn}
              aria-pressed={editing}
              onClick={() => setEditing(!editing)}
              data-testid="floor-edit-toggle"
            >
              {editing ? t('floor.doneEditing') : t('floor.edit')}
            </button>
          )}
          <Link to=".." relative="path" className={`${secondaryBtn} flex items-center`}>
            {t('catalog.backHome')}
          </Link>
        </div>
      </div>
      {isPending && <p className="text-lg">{t('catalog.loading')}</p>}
      {isError && <p className="text-lg text-red-700">{t('errors.internal')}</p>}
      {floor && zone && (
        <>
          <div role="tablist" className="flex flex-wrap gap-2">
            {floor.zones.map((z) => (
              <button
                key={z.id}
                role="tab"
                type="button"
                aria-selected={z.id === zone.id}
                data-testid={`zone-${z.name}`}
                className="min-h-12 rounded-xl border-2 px-5 text-lg font-medium aria-selected:text-on-primary"
                style={{
                  borderColor: z.color ?? '#5B6B70',
                  backgroundColor: z.id === zone.id ? (z.color ?? '#5B6B70') : undefined,
                }}
                onClick={() => setZoneId(z.id)}
              >
                {z.name}
              </button>
            ))}
          </div>
          {editing ? (
            <FloorEditor floor={floor} zoneId={zone.id} />
          ) : (
            <FloorService floor={floor} zoneId={zone.id} />
          )}
        </>
      )}
    </div>
  );
}
