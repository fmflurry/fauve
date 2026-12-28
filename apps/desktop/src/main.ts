import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { initializeLanguage, translate } from './app/core/i18n';
import { App } from './app/app.component';

initializeLanguage()
  .then(() => bootstrapApplication(App, appConfig))
  .catch((err: unknown) => {
    const message = err instanceof Error ? err.message : translate('Fauve failed to start');
    document.body.replaceChildren(document.createTextNode(message));
  });
