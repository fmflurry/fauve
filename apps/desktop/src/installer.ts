import { bootstrapApplication } from '@angular/platform-browser';
import { initializeLanguage } from './app/core/i18n';
import { Installer } from './app/modules/bots/presentation/first-run/installer.component';

void initializeLanguage().then(() => bootstrapApplication(Installer));
