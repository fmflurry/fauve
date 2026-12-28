import { translate } from '@/core/i18n';
import { workingStatusText } from './working-status';

export type WorkSource = 'tool' | 'intent' | 'reasoning' | 'delta';
export type WorkAction = 'read' | 'search' | 'tool' | 'write' | 'work' | 'delegate' | 'wait';
export type TurnResult = 'done' | 'error' | 'interrupted';
export type WorkPose = WorkAction | TurnResult | 'approval' | 'tired';

const phrases: Record<Exclude<WorkAction, 'work'>, readonly string[]> = {
  read: [
    'Reading your message',
    'Reading a file',
    'Reading files',
    'Looking through files',
    'Lecture de ton message',
    "Lecture d'un fichier",
    'Lecture des fichiers',
    'Parcours des fichiers',
  ],
  search: [
    'Web search',
    'Searching the web',
    'Browsing the internet',
    'Browsing the web',
    'Searching files',
    'Recherche sur le web',
    'Consultation du web',
    'Navigation web',
    'Recherche dans le code',
  ],
  write: ['Writing the reply', 'Writing a file', 'Rédaction de la réponse'],
  tool: [
    'Running tools',
    'Running a command',
    'Running a script',
    'Editing a file',
    'Moving a file',
    'Deleting files',
    'Deleting a file',
    'Organizing files',
    'Running the tests',
    'Building the project',
    'Installing dependencies',
    'Checking the code',
    'Compacting context',
    "Exécution d'une commande",
    "Exécution d'outils",
    "Exécution d'un script",
    'Modification du code',
    "Suppression d'un fichier",
    'Suppression de fichiers',
    "Déplacement d'un fichier",
    'Rangement des fichiers',
    'Lancement des tests',
    'Compilation du projet',
    'Installation des dépendances',
    'Vérification du code',
    'Compactage du contexte',
  ],
  delegate: [
    'Talking with another golem',
    'Handing off a task',
    "Délégation d'une tâche",
    'Échange avec un autre golem',
  ],
  wait: [
    'Waiting for a response',
    'Waiting for the server',
    'Waiting for an external service',
    'Waiting for coding report',
    'En attente d’une réponse',
    "En attente d'une réponse",
    'En attente du serveur',
  ],
};
const byPhrase = new Map<string, WorkAction>();
for (const action of Object.keys(phrases) as (keyof typeof phrases)[]) {
  for (const phrase of phrases[action]) byPhrase.set(phrase, action);
}

export function workAction(
  status: string | null,
  source?: WorkSource,
  label: string | null = null,
): WorkAction {
  if (source === 'delta') return 'write';
  if (source === 'reasoning' || source === 'intent') return 'work';
  if (status === null) return 'read';
  const text = workingStatusText(status, label).replaceAll('’', "'");
  if (/^(Asking |Échange avec )\S/.test(text)) return 'delegate';
  return byPhrase.get(text) ?? (source === 'tool' ? 'tool' : 'work');
}

export const actionLabels: Record<WorkAction, string> = {
  get read() {
    return translate('Reading');
  },
  get search() {
    return translate('Searching');
  },
  get tool() {
    return translate('Using tools');
  },
  get write() {
    return translate('Writing');
  },
  get work() {
    return translate('Working');
  },
  get delegate() {
    return translate('With another golem');
  },
  get wait() {
    return translate('Waiting for a response');
  },
};
