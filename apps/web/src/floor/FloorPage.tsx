import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LayoutGrid } from '../components/icons';
import { PageHeader } from '../components/PageHeader';
import { useCan } from '../auth/store';
import { secondaryBtn } from '../catalog/ui';
import { useFloor } from './api';
import { FloorEditor } from './FloorEditor';
import { FloorService } from './FloorService';
import { QrSheetDialog } from './QrSheet';

/** Plan de salle : service (E3-2) et modification (E3-1, droit settings.manage). */
export function FloorPage() {
  const { t } = useTranslation();
  const can = useCan();
  const { data: floor, isPending, isError } = useFloor();
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [qr, setQr] = useState(false);
  const zone = floor?.zones.find((z) => z.id === zoneId) ?? floor?.zones[0];

  return (
    <div className="flex w-full max-w-6xl flex-col gap-4 text-left">
      <PageHeader
        title={editing ? t('floor.editTitle') : t('floor.title')}
        icon={LayoutGrid}
        actions={
          can('settings.manage') && (
            <>
              {/* E11 (règle 8) — feuille des QR codes du menu */}
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => setQr(true)}
                data-testid="floor-qr"
              >
                {t('qrSheet.button')}
              </button>
              <button
                type="button"
                className={secondaryBtn}
                aria-pressed={editing}
                onClick={() => setEditing(!editing)}
                data-testid="floor-edit-toggle"
              >
                {editing ? t('floor.doneEditing') : t('floor.edit')}
              </button>
            </>
          )
        }
      />
      {isPending && <p className="text-base">{t('catalog.loading')}</p>}
      {isError && <p className="text-base text-danger-ink">{t('errors.internal')}</p>}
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
                className="min-h-12 rounded-full border-2 px-5 text-base font-semibold aria-selected:text-white"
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
      {qr && <QrSheetDialog onClose={() => setQr(false)} />}
    </div>
  );
}
