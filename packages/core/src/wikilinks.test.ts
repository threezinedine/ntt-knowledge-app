import { describe, expect, it } from 'vitest';
import {
  createWikilinkResolver,
  linkMentions,
  liveWikilinks,
  parseWikilinks,
  renameWikilinks,
  wikilinkPairs,
  wikilinkSyncInputSchema,
  wikilinkText,
} from './wikilinks.js';

describe('parseWikilinks', () => {
  it('reads targets and labels', () => {
    expect(parseWikilinks('See [[Redis]] and [[ Kafka | the log ]].')).toEqual([
      { start: 4, end: 13, target: 'Redis', label: null },
      { start: 18, end: 39, target: 'Kafka', label: 'the log' },
    ]);
    expect(parseWikilinks('[[]] [[a\nb]] [single]')).toEqual([]);
  });
});

describe('createWikilinkResolver', () => {
  it('prefers the exact title, then any case, then the oldest node', () => {
    const resolve = createWikilinkResolver([
      { id: '02', title: 'Redis', shortTitle: null },
      { id: '01', title: 'redis', shortTitle: null },
      { id: '03', title: 'Kafka', shortTitle: null },
      { id: '00', title: 'Kafka', shortTitle: null },
    ]);
    expect(resolve('Redis')).toBe('02');
    expect(resolve('redis')).toBe('01');
    expect(resolve('REDIS')).toBe('01'); // any case: the oldest of both
    expect(resolve(' Kafka ')).toBe('00');
    expect(resolve('Nope')).toBeNull();
  });
});

describe('linkMentions', () => {
  it('links whole-word mentions, any case, keeping the text as written', () => {
    expect(linkMentions('Redis is fast; I like redis.', ['Redis'])).toBe(
      '[[Redis]] is fast; I like [[Redis|redis]].',
    );
    expect(linkMentions('Redistribute, PreRedis', ['Redis'])).toBe('Redistribute, PreRedis');
  });

  it('works with Vietnamese letters', () => {
    expect(linkMentions('Học máy là gì? học máy!', ['Học máy'])).toBe(
      '[[Học máy]] là gì? [[Học máy|học máy]]!',
    );
    // "máy" inside a longer word is not a mention.
    expect(linkMentions('máyvi', ['máy'])).toBe('máyvi');
  });

  it('takes the longest title where two overlap', () => {
    expect(linkMentions('Redis cluster setup', ['Redis', 'Redis cluster'])).toBe(
      '[[Redis cluster]] setup',
    );
  });

  it('leaves code, links and URLs alone', () => {
    const text = [
      'Use `Redis` here, [Redis](https://redis.io), <https://x.io/Redis>,',
      'https://example.com/Redis, [[Redis]] and ![Redis](r.png).',
      '```',
      'Redis in a fence',
      '```',
      'Redis outside.',
    ].join('\n');
    expect(linkMentions(text, ['Redis'])).toBe(text.replace('Redis outside', '[[Redis]] outside'));
  });

  it('skips titles too short or with brackets, and does nothing without titles', () => {
    expect(linkMentions('Go and AI', ['Go', 'AI'])).toBe('Go and AI');
    expect(linkMentions('a [b] c', ['[b]'])).toBe('a [b] c');
    expect(linkMentions('text', [])).toBe('text');
  });
});

describe('linkMentions on tricky markdown', () => {
  const titles = ['Redis', 'Redis Cluster', 'Tiếng'];
  const unchanged = [
    'See [Redis][1].\n\n[1]: https://redis.io',
    '[redis]: https://redis.io',
    '    redis-cli ping Redis',
    'www.redis.io and me@redis.io',
    'https://en.wikipedia.org/wiki/(x)/redis',
    '<!-- Redis --> <span title="Redis">x</span>',
    '| db | x |\n|---|---|\n| redis | 1 |',
    'redis-cli and redis.conf',
    // NFD: "Tiếng" as base letters plus combining accents, inside a longer word.
    'Tiếngs',
  ];
  it.each(unchanged)('leaves %j alone', (text) => {
    expect(linkMentions(text, titles)).toBe(text);
  });

  it('does not cut a decomposed (NFD) Vietnamese word before its accents', () => {
    const tieng = `Tie${String.fromCodePoint(0x302, 0x301)}ng Vie${String.fromCodePoint(0x323, 0x302)}t`;
    expect(linkMentions(tieng, ['Tie'])).toBe(tieng);
  });

  it('never links across a line break', () => {
    expect(linkMentions('Notes on Redis\nCluster here', titles)).toBe(
      'Notes on [[Redis]]\nCluster here',
    );
  });

  it('in a table, links only what needs no label', () => {
    expect(linkMentions('| Redis | redis |', ['Redis'])).toBe('| [[Redis]] | redis |');
    const noLeadingPipe = 'db | x\n---|---\nredis | 1';
    expect(linkMentions(noLeadingPipe, ['Redis'])).toBe(noLeadingPipe);
    // A pipe inside code or an existing link doesn't count.
    expect(linkMentions('`a|b` redis', ['Redis'])).toBe('`a|b` [[Redis|redis]]');
  });

  it('a shorter title still matches next to a protected part', () => {
    expect(linkMentions('`Redis` Cluster', ['Redis Cluster', 'Cluster'])).toBe(
      '`Redis` [[Cluster]]',
    );
  });

  it('matches titles with runs of spaces', () => {
    expect(linkMentions('about Foo  Bar', ['Foo  Bar'])).toBe('about [[Foo  Bar]]');
  });

  const samples = [
    'Redis and redis, Redis Cluster\nredis cluster',
    '| redis | Redis |',
    'Tiếng Việt, tiếng việt',
    'x [[Redis|redis]] y redis',
    'Notes on Redis\nCluster here',
  ];
  it.each(samples)('is idempotent on %j', (text) => {
    const once = linkMentions(text, titles);
    expect(linkMentions(once, titles)).toBe(once);
  });
});

describe('renameWikilinks', () => {
  it('rewrites links to the old title, keeping labels', () => {
    expect(renameWikilinks('[[Redis]], [[redis|the cache]], [[Kafka]]', 'Redis', 'Valkey')).toBe(
      '[[Valkey]], [[Valkey|the cache]], [[Kafka]]',
    );
  });

  it('leaves code and plain text alone', () => {
    const text = 'Redis, `[[Redis]]`';
    expect(renameWikilinks(text, 'Redis', 'Valkey')).toBe(text);
  });

  it('refuses a new title that cannot sit in a link', () => {
    expect(renameWikilinks('[[Redis]]', 'Redis', 'a|b')).toBe('[[Redis]]');
  });
});

describe('wikilinkPairs', () => {
  it('resolves links to node pairs, once each, not to itself, not inside code', () => {
    const nodes = [
      {
        id: '01',
        title: 'Redis',
        shortTitle: null,
        content: 'See [[Kafka]], [[kafka|again]], [[Redis]], [[Nope]].',
      },
      {
        id: '02',
        title: 'Kafka',
        shortTitle: null,
        content: '`[[Redis]]` in code; [[Redis|the cache]] for real.',
      },
      { id: '03', title: 'Plain', shortTitle: null, content: 'no links' },
    ];
    expect(wikilinkPairs(nodes)).toEqual([
      { fromId: '01', toId: '02' },
      { fromId: '02', toId: '01' },
    ]);
  });
});

describe('short names', () => {
  const isa = { id: '02', title: 'Instruction Set Architecture', shortTitle: 'ISA' };

  it('open the same note as its title; another note with that title wins', () => {
    const resolve = createWikilinkResolver([isa]);
    expect(resolve('ISA')).toBe('02');
    expect(resolve('isa')).toBe('02');
    expect(resolve('instruction set architecture')).toBe('02');
    const withTitle = (title: string) =>
      createWikilinkResolver([isa, { id: '03', title, shortTitle: null }]);
    expect(withTitle('ISA')('ISA')).toBe('03');
    // Not one that only matches in another case: "CAN" is not the note "can".
    expect(withTitle('isa')('ISA')).toBe('02');
    expect(withTitle('isa')('isa')).toBe('03');
  });

  it('a link shows the name the note shows, whichever was written', () => {
    const show = (target: string, label: string | null, showShort: boolean) =>
      wikilinkText({ target, label }, { ...isa, showShort });
    expect(show('ISA', null, false)).toBe('Instruction Set Architecture');
    expect(show('Instruction Set Architecture', null, true)).toBe('ISA');
    expect(show('Instruction Set Architecture', 'instruction set architecture', true)).toBe('ISA');
    expect(show('ISA', 'the instruction set', true)).toBe('the instruction set');
    expect(
      wikilinkText(
        { target: 'Redis', label: 'redis' },
        { title: 'Redis', shortTitle: null, showShort: false },
      ),
    ).toBe('redis');
  });

  it('are linked as mentions only as they are written, titles first', () => {
    const link = (text: string) => linkMentions(text, ['CAN bus', 'Redis'], ['CAN', 'OS']);
    const once = link('You can use CAN or a can bus on redis. OS.');
    expect(once).toBe('You can use [[CAN]] or a [[CAN bus|can bus]] on [[Redis|redis]]. OS.');
    expect(link(once)).toBe(once);
  });

  it('the longest name wins, title or short; a rejected one hides no other', () => {
    expect(linkMentions('the CAN bus here', ['bus'], ['CAN bus'])).toBe('the [[CAN bus]] here');
    expect(linkMentions('the can bus here', ['bus', 'can'], ['CAN bus'])).toBe(
      'the [[can]] [[bus]] here',
    );
    expect(linkMentions('the CAN Bus here', [], ['CAN bus', 'CAN'])).toBe('the [[CAN]] Bus here');
    // In a table a match that would need a label is left whole.
    for (const row of ['| CAN Bus | x |', '| CAN  bus | x |']) {
      expect(linkMentions(row, ['CAN bus', 'bus'], ['CAN'])).toBe(row);
    }
  });
});

describe('wikilinkSyncInputSchema', () => {
  it('takes whether the node was just created, nothing else', () => {
    expect(wikilinkSyncInputSchema.safeParse({ created: true }).success).toBe(true);
    expect(wikilinkSyncInputSchema.safeParse({ created: false }).success).toBe(true);
    expect(wikilinkSyncInputSchema.safeParse({}).success).toBe(false);
    expect(wikilinkSyncInputSchema.safeParse({ created: true, x: 1 }).success).toBe(false);
  });
});

describe('one long unbroken line (a hex dump, a row of brackets)', () => {
  const N = 200_000;
  it.each([
    ['letters', 'deadbeef'.repeat(N / 8)],
    ['dots', 'a.'.repeat(N / 2)],
    ['backticks', '`'.repeat(N)],
    ['tildes', '~'.repeat(N)],
    ['opening brackets', '['.repeat(N)],
    ['opening tags', '<a'.repeat(N / 2)],
    ['open links', '[a]('.repeat(N / 4)],
  ])('takes linear time: %s', (_name, line) => {
    const start = Date.now();
    expect(linkMentions(`${line} Redis`, ['Redis'])).toBe(`${line} [[Redis]]`);
    expect(liveWikilinks(`${line} [[Redis]]`)).toHaveLength(1);
    // Quadratic, each took from seconds to minutes.
    expect(Date.now() - start).toBeLessThan(1_000);
  });

  it('still leaves links, tags, URLs and addresses alone', () => {
    for (const text of [
      '[Redis](x) and [see Redis]',
      '<b title="Redis">',
      'https://redis.io/Redis',
      '(https://x.y/Redis)',
      'mail redis@redis.io',
      '![Redis](a.png)',
      '[a [Redis] b',
    ]) {
      expect(linkMentions(text, ['Redis'])).toBe(text);
    }
  });
});
