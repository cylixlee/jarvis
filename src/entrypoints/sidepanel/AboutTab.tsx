import { browser } from 'wxt/browser';
import { ConfirmButton } from '@/ui/ConfirmButton';
import { actions } from './store';
import { t } from '@/i18n';

export function AboutTab() {
  const version = browser.runtime.getManifest().version;
  return (
    <div class="flex flex-col gap-3 text-[12px]">
      <div>
        <span class="text-[var(--muted)]">{t('about.version')}: </span>
        {version}
      </div>
      <p class="text-[var(--muted)]">{t('about.security')}</p>
      <ConfirmButton
        class="btn btn-danger self-start"
        message={t('about.clearDataConfirm')}
        onConfirm={() => void actions.clearAllData()}
      >
        {t('about.clearData')}
      </ConfirmButton>
    </div>
  );
}
