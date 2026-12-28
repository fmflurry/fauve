import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { chooseLanguage, languageChoice, languageError, languages, translate } from '@/core/i18n';
import { Combobox } from './combobox/combobox.component';

@Component({
  selector: 'fauve-language-picker',
  imports: [Combobox],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './language-picker.component.html',
  styleUrl: './language-picker.component.css',
})
export class LanguagePicker {
  protected readonly tr = translate;
  protected readonly choice = languageChoice;
  protected readonly choose = chooseLanguage;
  protected readonly failed = languageError;
  protected readonly options = computed(() => [
    { id: 'auto', label: translate('Device language') },
    ...Object.entries(languages).map(([id, label]) => ({ id, label })),
  ]);
}
