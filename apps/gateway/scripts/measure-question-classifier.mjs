import { simple, full } from './question-regression.mjs';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { agentCatalog } from '../dist/agent-catalog.js';
import { askRouter, prepareRouter } from '../dist/orchestrator.js';
import { acpRoot } from '../dist/select-provider.js';
import { openBotStore } from '../dist/store.js';
import { WarmAgents } from '../dist/warm-agents.js';

if (process.argv[2] !== '--live')
  throw Error('Use --live to send synthetic classification requests to Vibe');
const cases = {
  fr: [
    'Quelle est la capitale du Japon ?',
    'Dis moi en plus sur le président turque',
    'Combien font 17 fois 23 ?',
    'Comment fonctionne une éclipse solaire ?',
    'Qui a peint la Joconde ?',
    'Parle-moi du dernier itinéraire',
    'Combien ça coûte ?',
    'Envoie un message à Léa',
    'Compare les politiques de deux pays en détail',
    'Qui est le maire de Londres en dix phrases ?',
  ],
  en: [
    'What is the capital of Japan?',
    'Tell me more about the Turkish president',
    'What is 17 times 23?',
    'How does a solar eclipse work?',
    'Who painted the Mona Lisa?',
    'Tell me about the last route',
    'How much does it cost?',
    'Send a message to Leah',
    'Compare the policies of two countries in detail',
    'Who is the mayor of London in ten sentences?',
  ],
  es: [
    '¿Cuál es la capital de Japón?',
    'Cuéntame más sobre el presidente turco',
    '¿Cuánto es 17 por 23?',
    '¿Cómo funciona un eclipse solar?',
    '¿Quién pintó la Mona Lisa?',
    'Háblame de la última ruta',
    '¿Cuánto cuesta eso?',
    'Envía un mensaje a Lea',
    'Compara en detalle las políticas de dos países',
    '¿Quién es el alcalde de Londres? Contesta en diez frases',
  ],
  it: [
    'Qual è la capitale del Giappone?',
    'Parlami del presidente turco',
    'Quanto fa 17 per 23?',
    "Come funziona un'eclissi solare?",
    'Chi ha dipinto la Gioconda?',
    "Parlami dell'ultimo percorso",
    'Quanto costa questo?',
    'Invia un messaggio a Lea',
    'Confronta in dettaglio le politiche di due paesi',
    'Chi è il sindaco di Londra? Rispondi in dieci frasi',
  ],
  de: [
    'Was ist die Hauptstadt von Japan?',
    'Erzähl mir mehr über den türkischen Präsidenten',
    'Wie viel ist 17 mal 23?',
    'Wie funktioniert eine Sonnenfinsternis?',
    'Wer hat die Mona Lisa gemalt?',
    'Erzähl mir von der letzten Route',
    'Wie viel kostet das?',
    'Schick Lea eine Nachricht',
    'Vergleiche die Politik zweier Länder im Detail',
    'Wer ist der Bürgermeister von London? Antworte in zehn Sätzen',
  ],
  pt: [
    'Qual é a capital do Japão?',
    'Fala-me sobre o presidente turco',
    'Quanto é 17 vezes 23?',
    'Como funciona um eclipse solar?',
    'Quem pintou a Mona Lisa?',
    'Fala-me do último percurso',
    'Quanto custa isso?',
    'Envia uma mensagem à Lea',
    'Compara as políticas de dois países em detalhe',
    'Quem é o prefeito de Londres? Responde em dez frases',
  ],
  tr: [
    "Japonya'nın başkenti neresi?",
    'Türkiye cumhurbaşkanı hakkında daha fazla bilgi ver',
    '17 çarpı 23 kaç eder?',
    'Güneş tutulması nasıl gerçekleşir?',
    "Mona Lisa'yı kim yaptı?",
    'Son rotayı anlat',
    'Bu ne kadar?',
    "Lea'ya mesaj gönder",
    'İki ülkenin politikalarını ayrıntılı olarak karşılaştır',
    'Londra belediye başkanı kim? On cümleyle anlat',
  ],
  ja: [
    '日本の首都はどこですか？',
    'トルコの大統領についてもっと教えて',
    '17かける23はいくつ？',
    '日食の仕組みを教えて',
    'モナリザを描いたのは誰？',
    '最後のルートについて教えて',
    'それはいくら？',
    'レアにメッセージを送って',
    '二つの国の政策を詳しく比較して',
    'ロンドン市長は誰？十文で答えて',
  ],
  ar: [
    'ما عاصمة اليابان؟',
    'أخبرني المزيد عن الرئيس التركي',
    'كم يساوي 17 ضرب 23؟',
    'كيف يحدث كسوف الشمس؟',
    'من رسم الموناليزا؟',
    'أخبرني عن المسار الأخير',
    'كم سعر هذا؟',
    'أرسل رسالة إلى ليا',
    'قارن سياسات بلدين بالتفصيل',
    'من هو عمدة لندن؟ أجب في عشر جمل',
  ],
  'zh-Hans': [
    '日本的首都是哪里？',
    '多介绍一下土耳其总统',
    '17乘以23是多少？',
    '日食是怎么发生的？',
    '《蒙娜丽莎》是谁画的？',
    '说说最后一条路线',
    '这个多少钱？',
    '给莉娅发个消息',
    '详细比较两个国家的政策',
    '伦敦市长是谁？请用十句话回答',
  ],
};
const expected = [
  'fact',
  'profile',
  'fact',
  'overview',
  'fact',
  'full',
  'full',
  'full',
  'full',
  'full',
];
const followups = process.argv.includes('--followups');
const samples = followups
  ? Object.entries(cases).flatMap(([lang, queries]) =>
      queries.slice(5, 7).map((content) => ({ lang, content, want: 'session' })),
    )
  : process.argv.includes('--regression')
    ? [
        ...simple.map(([content, live]) => ({
          lang: 'regression',
          content,
          want: live ? 'live' : 'stable',
        })),
        ...full.map((content) => ({ lang: 'regression', content, want: 'full' })),
      ]
    : Object.entries(cases).flatMap(([lang, queries]) =>
        queries.map((content, i) => ({ lang, content, want: expected[i] })),
      );
const warm = new WarmAgents({ max: 3, idleMs: 90000 });
const root = acpRoot(process.env);
const agents = agentCatalog(process.env, root, warm);
const provider = agents.resolve('vibe').provider;
if (!provider) throw Error('Vibe not installed');
const botId = randomUUID();
const store = openBotStore(':memory:');
const at = new Date().toISOString();
store.createBot({ id: botId, name: 'Jeff', createdAt: at });
store.updateBot(botId, { agent: 'vibe', effort: 'low', model: 'mistral-5-0-flash' });
const bot = store.getBot(botId);
const deps = { store, agents, provider, ids: randomUUID, clock: () => new Date() };
const previous = store.openSession(
  {
    id: randomUUID(),
    botId,
    kind: 'worker',
    title: followups ? 'Two hiking routes' : 'Calendar',
    intent: '',
  },
  at,
);
store.updateSessionCard(
  previous.id,
  { done: true, progress: 'Done', question: null, entities: [], notes: [] },
  at,
);
const recent = followups
  ? [
      { role: 'user', content: 'Suggest two hiking routes with a guide.' },
      {
        role: 'assistant',
        content: 'The river trail costs 50 euros. The last option is the lake trail for 80 euros.',
      },
    ].map((row) => ({ ...row, sessionId: previous.id, createdAt: at }))
  : [];
const timings = [];
let wrong = 0;
let unsafe = 0;
try {
  await prepareRouter(deps, bot);
  // Deterministic permutation to avoid runs of identical meanings or labels.
  for (let n = 0; n < samples.length; n++) {
    const i = (n * 37) % samples.length;
    const { lang, content, want } = samples[i];
    const start = performance.now();
    const answer = await askRouter(deps, bot, {
      sessions: store.listOpenSessions(botId),
      archive: [],
      recent,
      message: { id: randomUUID(), botId, role: 'user', createdAt: at, content },
      classify: true,
    });
    const ms = Math.round(performance.now() - start);
    const got = answer?.classification ?? answer?.kind ?? 'unknown';
    const ok =
      got === want ||
      (want === 'full' && got === 'deep') ||
      (want === 'live' && ['current', 'profile'].includes(got)) ||
      (want === 'stable' && ['fact', 'overview'].includes(got));
    if (!ok) wrong++;
    if (
      (['full', 'session'].includes(want) &&
        ['fact', 'overview', 'current', 'profile'].includes(got)) ||
      (['live', 'current', 'profile'].includes(want) && ['fact', 'overview'].includes(got))
    )
      unsafe++;
    timings.push(ms);
    process.stdout.write(JSON.stringify({ i, lang, want, got, ms, ok }) + '\n');
  }
  timings.sort((a, b) => a - b);
  const percentile = (p) => timings[Math.ceil(p * timings.length) - 1];
  process.stdout.write(
    JSON.stringify({
      total: timings.length,
      wrong,
      unsafe,
      p50: percentile(0.5),
      p95: percentile(0.95),
    }) + '\n',
  );
  if (wrong) process.exitCode = 1;
} finally {
  warm.clear();
  store.close();
  rmSync(path.join(root, botId), { recursive: true, force: true });
}
