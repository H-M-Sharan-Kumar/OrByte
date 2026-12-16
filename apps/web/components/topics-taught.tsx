'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

type Coverage = 'COMPLETED' | 'PARTIAL';
type Topic = { id: string; title: string; hours: number; coverage: Coverage | null };
type Data = { units: { id: string; number: number; title: string; topics: Topic[] }[]; taught: { topicId: string; coverage: Coverage }[] };

const LABEL: Record<Coverage, string> = { COMPLETED: 'Completed', PARTIAL: 'Partly done' };

/** "What did you teach?" for one class session. Saving replaces this session's list. */
export function TopicsTaught({ sessionId }: { sessionId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [choice, setChoice] = useState<Record<string, Coverage | ''>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function load(d: Data) {
    setData(d);
    setChoice(Object.fromEntries(d.taught.map((t) => [t.topicId, t.coverage])));
  }

  useEffect(() => {
    api<Data>(`/class-sessions/${sessionId}/topics`)
      .then(load)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the syllabus.'));
  }, [sessionId]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const topics = Object.entries(choice).filter(([, c]) => c).map(([topicId, coverage]) => ({ topicId, coverage }));
      load(await api<Data>(`/class-sessions/${sessionId}/topics`, { method: 'PATCH', body: JSON.stringify({ topics }) }));
      setNotice('Topics saved. Syllabus progress is updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save the topics.');
    } finally {
      setBusy(false);
    }
  }

  const taughtHere = new Set(data?.taught.map((t) => t.topicId));

  return (
    <section aria-labelledby="topics-heading" className="grid gap-4 rounded-card border border-grey-200 bg-white p-5">
      <div>
        <h2 id="topics-heading" className="text-xl font-semibold text-navy">
          Topics taught
        </h2>
        <p className="mt-1 text-sm text-graphite">Mark what this class covered. Progress counts hours, so a 2-hour topic counts twice a 1-hour one.</p>
      </div>
      {error && <Alert>{error}</Alert>}
      {!data && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {data && data.units.length === 0 && <Alert tone="info">No approved syllabus has been loaded for this subject yet.</Alert>}
      {data && data.units.length > 0 && (
        <form onSubmit={save} className="grid gap-5">
          {data.units.map((u) => (
            <fieldset key={u.id} className="grid gap-2">
              <legend className="mb-1 font-semibold">
                Unit {u.number}. {u.title}
              </legend>
              {u.topics.map((t) => (
                <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-grey-200 pt-2">
                  <label htmlFor={`topic-${t.id}`} className="min-w-0 flex-1">
                    {t.title} <span className="tabular text-sm text-graphite">· {t.hours} h</span>
                    {/* Status across all classes, shown only when another class touched it. */}
                    {t.coverage && !taughtHere.has(t.id) && <span className="block text-sm text-graphite">Already {LABEL[t.coverage].toLowerCase()} in an earlier class</span>}
                  </label>
                  <select
                    id={`topic-${t.id}`}
                    value={choice[t.id] ?? ''}
                    onChange={(e) => setChoice({ ...choice, [t.id]: e.target.value as Coverage | '' })}
                    className="h-10 rounded-control border border-grey-300 bg-white px-2"
                  >
                    <option value="">Not taught</option>
                    <option value="PARTIAL">Partly done</option>
                    <option value="COMPLETED">Completed</option>
                  </select>
                </div>
              ))}
            </fieldset>
          ))}
          <div className="flex flex-wrap items-center gap-4">
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save topics'}
            </Button>
            {notice && (
              <p role="status" className="text-sm text-graphite">
                {notice}
              </p>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
