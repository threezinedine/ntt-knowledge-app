import type { LearningStats, StatsWeek } from '@km/core';
import { useStats } from '../../api/queries';
import { tooltip } from '../../commands/useCommandTooltip';
import { useI18n } from '../../i18n/context';
import { tagColor, useTagIndex } from '../tags/useTagIndex';

/** The longest-neglected fields are listed; the rest are only counted. */
const NEGLECTED_SHOWN = 10;

/** A field's colour and its place in the tag tree ("Computer / CPU"). */
function FieldName({ tagId }: { tagId: string }) {
  const index = useTagIndex();
  const path: string[] = [];
  for (let n = index.byId.get(tagId); n; n = index.byId.get(n.tag.parentId ?? '')) {
    path.unshift(n.tag.name);
  }
  return (
    <span className="stats-field">
      <span
        className="field-dot"
        style={{ background: tagColor(index, tagId) }}
        aria-hidden="true"
      />
      {path.join(' / ')}
    </span>
  );
}

/**
 * Learning statistics on their own tab: new notes per week, which fields went
 * up a level and when, and which have been left alone. Worked out on read
 * from the graph (see @km/core stats.ts). Not in the phone app.
 */
export function StatsPage() {
  const { t, errorText } = useI18n();
  const stats = useStats();
  return (
    <div className="stats-page">
      <h1>{t('stats.title')}</h1>
      {stats.isError && <p className="error">{errorText(stats.error)}</p>}
      {stats.isPending && <p className="muted">{t('common.loading')}</p>}
      {stats.data && <Stats stats={stats.data} />}
    </div>
  );
}

function Stats({ stats }: { stats: LearningStats }) {
  const { t, locale } = useI18n();
  const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
  const fullDay = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  const { weeks, neglected } = stats;
  const current = weeks.at(-1);
  const previous = weeks.at(-2);
  const levelUpWeeks = weeks.filter((w) => w.levelUps.length > 0).reverse();
  const weekName = (w: StatsWeek) =>
    w === current ? t('stats.thisWeek') : t('stats.weekOf', { date: day.format(w.start) });

  return (
    <>
      <section className="server-card" aria-labelledby="stats-notes">
        <h2 id="stats-notes">{t('stats.notesPerWeek')}</h2>
        <p className="stats-headline">
          <strong>{current?.notes ?? 0}</strong>{' '}
          {t('stats.headline', { previous: previous?.notes ?? 0 })}
        </p>
        <WeekBars weeks={weeks} weekName={weekName} />
        <details>
          <summary>{t('stats.asTable')}</summary>
          <table className="stats-table">
            <thead>
              <tr>
                <th scope="col">{t('stats.week')}</th>
                <th scope="col">{t('stats.newNotes')}</th>
              </tr>
            </thead>
            <tbody>
              {[...weeks].reverse().map((w) => (
                <tr key={w.start}>
                  <th scope="row">{weekName(w)}</th>
                  <td>{w.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </section>

      <section className="server-card" aria-labelledby="stats-levels">
        <h2 id="stats-levels">{t('stats.levelUps')}</h2>
        {levelUpWeeks.length === 0 && (
          <p className="muted">{t('stats.noLevelUps', { weeks: weeks.length })}</p>
        )}
        {levelUpWeeks.map((w) => (
          <div key={w.start}>
            <h3>{weekName(w)}</h3>
            <ul className="stats-list" aria-label={weekName(w)}>
              {w.levelUps.map((up) => (
                <li key={up.tagId}>
                  <FieldName tagId={up.tagId} />
                  <span className="stats-value">
                    {t('stats.levelChange', { from: up.from, to: up.to })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <p className="muted small">{t('stats.levelUpsHint')}</p>
      </section>

      <section className="server-card" aria-labelledby="stats-neglected">
        <h2 id="stats-neglected">{t('stats.neglected')}</h2>
        {neglected.length === 0 ? (
          <p className="muted">{t('stats.noNeglected')}</p>
        ) : (
          <ul className="stats-list" aria-labelledby="stats-neglected">
            {neglected.slice(0, NEGLECTED_SHOWN).map((f) => (
              <li key={f.tagId}>
                <FieldName tagId={f.tagId} />
                <span className="stats-value" {...tooltip(fullDay.format(f.touchedAt))}>
                  {t('stats.daysAgo', { days: f.days })}
                </span>
              </li>
            ))}
          </ul>
        )}
        {neglected.length > NEGLECTED_SHOWN && (
          <p className="muted small">
            {t('stats.moreNeglected', { count: neglected.length - NEGLECTED_SHOWN })}
          </p>
        )}
        <p className="muted small">{t('stats.neglectedHint')}</p>
      </section>
    </>
  );
}

/** One bar a week. The numbers on it: this week's and the best week's; the rest on hover. */
function WeekBars({
  weeks,
  weekName,
}: {
  weeks: readonly StatsWeek[];
  weekName: (w: StatsWeek) => string;
}) {
  const { t, locale } = useI18n();
  const max = Math.max(1, ...weeks.map((w) => w.notes));
  const best = weeks.findLastIndex((w) => w.notes === max);
  const axis = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'numeric' });
  return (
    <div className="stats-bars" role="img" aria-label={t('stats.chartLabel')}>
      {weeks.map((w, i) => (
        <div
          key={w.start}
          className="stats-bar"
          {...tooltip(t('stats.barTip', { week: weekName(w), notes: w.notes }))}
        >
          <span className="stats-bar-plot">
            {(i === best || i === weeks.length - 1) && (
              <span className="stats-bar-value">{w.notes}</span>
            )}
            <span
              className="stats-bar-fill"
              style={{ height: `${String((w.notes / max) * 100)}%` }}
            />
          </span>
          {/* Every other date, counted back from this week, so they fit a phone. */}
          <span className="stats-bar-date">
            {(weeks.length - 1 - i) % 2 === 0 ? axis.format(w.start) : ''}
          </span>
        </div>
      ))}
    </div>
  );
}
