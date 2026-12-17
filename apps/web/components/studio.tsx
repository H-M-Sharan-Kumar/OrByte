'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Alert, Button, Field } from '@/components/ui';
import { ApiError, api, post } from '@/lib/api';

export type Job = { id: string; kind: 'EXCEL' | 'PRESENTATION' | 'RESEARCH'; status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED'; title: string; fileName: string | null; error: string | null; createdAt: string };
export type Allocation = { id: string; subject: { code: string; name: string }; group: { name: string } };
type Template = { id: string; description: string };

const input = 'h-11 w-full rounded-control border border-grey-300 bg-white px-3';
const area = 'w-full rounded-control border border-grey-300 bg-white p-3';
const card = 'grid gap-5 rounded-card border border-grey-200 bg-white p-5 sm:p-6';
const secondary = 'bg-white text-ink ring-1 ring-grey-300 hover:bg-grey-100';
const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
export const pending = (j: { status: Job['status'] }) => j.status === 'QUEUED' || j.status === 'RUNNING';
const classLabel = (a: Allocation) => `${a.subject.code} ${a.subject.name} · ${a.group.name}`;

/** Polls one job until it finishes. */
function useJob(id: string | null) {
  const [job, setJob] = useState<(Job & { result: unknown }) | null>(null);
  useEffect(() => {
    if (!id) return;
    let stop = false;
    const tick = async () => {
      const j = await api<Job & { result: unknown }>(`/ai/jobs/${id}`).catch(() => null);
      if (stop) return;
      setJob(j);
      if (!j || pending(j)) setTimeout(tick, 1500);
    };
    tick();
    return () => {
      stop = true;
    };
  }, [id]);
  return job;
}

// ── Excel ────────────────────────────────────────────────────────────────────
type Spec = { template: string; allocationId?: string; from?: string; to?: string; threshold?: number };

export function ExcelStudio({ ai, templates, allocations, onJob }: { ai: boolean; templates: Template[]; allocations: Allocation[]; onJob: (j: Job) => void }) {
  const [spec, setSpec] = useState<Spec>({ template: templates[0]?.id ?? '' });
  const [ask, setAsk] = useState('');
  const [explanation, setExplanation] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<'ask' | 'build' | null>(null);
  const needsClass = spec.template === 'attendance-summary' || spec.template === 'consolidated';

  async function interpret(e: FormEvent) {
    e.preventDefault();
    setBusy('ask');
    setError(null);
    setExplanation(null);
    try {
      const r = await post<{ spec: Spec; explanation: string }>('/ai/excel-requests/interpret', { request: ask });
      setSpec(r.spec);
      setExplanation(r.explanation);
    } catch (err) {
      setError(message(err, 'Could not read that request.'));
    } finally {
      setBusy(null);
    }
  }

  async function build(e: FormEvent) {
    e.preventDefault();
    setBusy('build');
    setError(null);
    setNotice(null);
    try {
      // Empty fields are left out rather than sent blank.
      const body = Object.fromEntries(Object.entries(spec).filter(([, v]) => v !== '' && v !== undefined));
      onJob(await post<Job>('/ai/excel-jobs', body));
      setNotice('Building. The workbook appears under “Your files” when it is ready.');
    } catch (err) {
      setError(message(err, 'Could not start the workbook.'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="excel-heading" className={card}>
      <div>
        <h2 id="excel-heading" className="text-2xl font-semibold text-navy">
          Excel workbooks
        </h2>
        <p className="mt-1 text-sm text-graphite">Built only from your own attendance and marks records. AI only helps pick the template and filters; it never writes the data.</p>
      </div>
      {ai && (
        <form onSubmit={interpret} className="grid gap-2">
          <label htmlFor="excel-ask" className="text-sm font-medium">
            Describe the workbook (optional)
          </label>
          <div className="flex flex-wrap gap-3">
            <input id="excel-ask" value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="e.g. students below 80% in Data Structures 3B this month" className={`${input} min-w-0 flex-1`} maxLength={500} />
            <Button type="submit" disabled={busy !== null || ask.trim().length < 5} className={secondary}>
              {busy === 'ask' ? 'Reading…' : 'Fill in for me'}
            </Button>
          </div>
          {explanation && (
            <p role="status" className="text-sm text-graphite">
              {explanation} Check the options below, then build.
            </p>
          )}
        </form>
      )}
      <form onSubmit={build} className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-1.5 sm:col-span-2">
          <label htmlFor="excel-template" className="text-sm font-medium">
            Template
          </label>
          <select id="excel-template" value={spec.template} onChange={(e) => setSpec({ ...spec, template: e.target.value })} className={input}>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.description}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-1.5 sm:col-span-2">
          <label htmlFor="excel-class" className="text-sm font-medium">
            Class{needsClass ? '' : ' (optional)'}
          </label>
          <select id="excel-class" value={spec.allocationId ?? ''} onChange={(e) => setSpec({ ...spec, allocationId: e.target.value || undefined })} className={input} required={needsClass}>
            <option value="">{needsClass ? 'Choose a class' : 'All my classes'}</option>
            {allocations.map((a) => (
              <option key={a.id} value={a.id}>
                {classLabel(a)}
              </option>
            ))}
          </select>
        </div>
        <Field label={spec.template === 'absentees' ? 'From' : 'From (optional)'} id="excel-from" type="date" value={spec.from ?? ''} onChange={(e) => setSpec({ ...spec, from: e.target.value || undefined })} required={spec.template === 'absentees'} />
        <Field label={spec.template === 'absentees' ? 'To' : 'To (optional)'} id="excel-to" type="date" value={spec.to ?? ''} onChange={(e) => setSpec({ ...spec, to: e.target.value || undefined })} required={spec.template === 'absentees'} />
        {(spec.template === 'attendance-summary' || spec.template === 'low-attendance') && (
          <Field label="Attendance threshold %" id="excel-threshold" type="number" min={1} max={100} placeholder="75" value={spec.threshold ?? ''} onChange={(e) => setSpec({ ...spec, threshold: e.target.value ? Number(e.target.value) : undefined })} />
        )}
        <div className="flex flex-wrap items-center gap-4 sm:col-span-2">
          <Button type="submit" disabled={busy !== null}>
            {busy === 'build' ? 'Starting…' : 'Build workbook'}
          </Button>
          {notice && (
            <p role="status" className="text-sm text-graphite">
              {notice}
            </p>
          )}
        </div>
      </form>
      {error && <Alert>{error}</Alert>}
    </section>
  );
}

// ── Presentation ─────────────────────────────────────────────────────────────
type Slide = { title: string; bullets: string[]; notes: string };
type Outline = { title: string; slides: Slide[]; references: string[] };
export type Seed = { topic: string; researchJobId: string };

export function PresentationStudio({ ai, allocations, seed, onJob }: { ai: boolean; allocations: Allocation[]; seed: Seed | null; onJob: (j: Job) => void }) {
  const [topic, setTopic] = useState('');
  const [allocationId, setAllocationId] = useState('');
  const [researchJobId, setResearchJobId] = useState<string | null>(null);
  const [slideCount, setSlideCount] = useState(8);
  const [audience, setAudience] = useState('');
  const [outline, setOutline] = useState<Outline | null>(null);
  const [theme, setTheme] = useState<'light' | 'navy'>('light');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<'outline' | 'build' | null>(null);

  useEffect(() => {
    if (!seed) return;
    setTopic(seed.topic);
    setResearchJobId(seed.researchJobId);
    setOutline(null);
    document.getElementById('slides-heading')?.scrollIntoView({ behavior: 'smooth' });
  }, [seed]);

  async function draft(e: FormEvent) {
    e.preventDefault();
    setBusy('outline');
    setError(null);
    setNotice(null);
    try {
      setOutline(await post<Outline>('/ai/presentation-outlines', { topic, slideCount, ...(allocationId && { allocationId }), ...(researchJobId && { researchJobId }), ...(audience.trim() && { audience }) }));
    } catch (err) {
      setError(message(err, 'Could not draft the outline.'));
    } finally {
      setBusy(null);
    }
  }

  async function build() {
    if (!outline) return;
    setBusy('build');
    setError(null);
    try {
      const slides = outline.slides.map((s) => ({ ...s, bullets: s.bullets.map((b) => b.trim()).filter(Boolean) })).filter((s) => s.title.trim() && s.bullets.length);
      onJob(await post<Job>('/ai/presentation-jobs', { title: outline.title, slides, references: outline.references, theme }));
      setNotice('Building. The PowerPoint file appears under “Your files” when it is ready.');
    } catch (err) {
      setError(message(err, 'Could not build the slides.'));
    } finally {
      setBusy(null);
    }
  }

  const edit = (i: number, patch: Partial<Slide>) => outline && setOutline({ ...outline, slides: outline.slides.map((s, j) => (j === i ? { ...s, ...patch } : s)) });

  return (
    <section aria-labelledby="slides-heading" className={card}>
      <div>
        <h2 id="slides-heading" className="text-2xl font-semibold text-navy">
          Presentations
        </h2>
        <p className="mt-1 text-sm text-graphite">AI drafts an outline. You edit it, then OrByte builds the PowerPoint file. Nothing is built until you approve the outline.</p>
      </div>
      {!ai && <Alert tone="info">AI is not configured on this server yet, so outlines cannot be drafted. Ask the operator to set GEMINI_API_KEY.</Alert>}
      <form onSubmit={draft} className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Topic" id="slides-topic" value={topic} onChange={(e) => setTopic(e.target.value)} required minLength={3} maxLength={300} placeholder="e.g. Infix to postfix conversion" />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="slides-class" className="text-sm font-medium">
            Use the syllabus of (optional)
          </label>
          <select id="slides-class" value={allocationId} onChange={(e) => setAllocationId(e.target.value)} className={input}>
            <option value="">No class</option>
            {allocations.map((a) => (
              <option key={a.id} value={a.id}>
                {classLabel(a)}
              </option>
            ))}
          </select>
        </div>
        <Field label="Number of slides" id="slides-count" type="number" min={3} max={20} value={slideCount} onChange={(e) => setSlideCount(Number(e.target.value))} />
        <div className="sm:col-span-2">
          <Field label="Audience (optional)" id="slides-audience" value={audience} onChange={(e) => setAudience(e.target.value)} maxLength={120} placeholder="e.g. 3rd semester AIML students" />
        </div>
        {researchJobId && (
          <p className="text-sm text-graphite sm:col-span-2">
            Based on your research results; a references slide is added from the papers found.{' '}
            <button type="button" onClick={() => setResearchJobId(null)} className="font-medium text-steel underline underline-offset-4">
              Don’t use them
            </button>
          </p>
        )}
        <div className="sm:col-span-2">
          <Button type="submit" disabled={!ai || busy !== null}>
            {busy === 'outline' ? 'Drafting…' : outline ? 'Draft again' : 'Draft outline'}
          </Button>
        </div>
      </form>

      {outline && (
        <div className="grid gap-4 border-t border-grey-200 pt-5">
          <h3 className="text-lg font-semibold">Review the outline</h3>
          <Field label="Presentation title" id="outline-title" value={outline.title} onChange={(e) => setOutline({ ...outline, title: e.target.value })} maxLength={150} />
          <ol className="grid gap-4">
            {outline.slides.map((s, i) => (
              <li key={i} className="grid gap-3 rounded-control border border-grey-200 p-4">
                <div className="flex items-end gap-3">
                  <div className="min-w-0 flex-1">
                    <Field label={`Slide ${i + 1} title`} id={`slide-${i}-title`} value={s.title} onChange={(e) => edit(i, { title: e.target.value })} maxLength={120} />
                  </div>
                  <button type="button" onClick={() => setOutline({ ...outline, slides: outline.slides.filter((_, j) => j !== i) })} className="h-11 rounded-control px-3 text-sm font-medium text-steel underline underline-offset-4">
                    Remove<span className="sr-only"> slide {i + 1}</span>
                  </button>
                </div>
                <label htmlFor={`slide-${i}-bullets`} className="text-sm font-medium">
                  Bullets, one per line
                </label>
                <textarea id={`slide-${i}-bullets`} rows={Math.max(3, s.bullets.length)} value={s.bullets.join('\n')} onChange={(e) => edit(i, { bullets: e.target.value.split('\n') })} className={area} />
                <label htmlFor={`slide-${i}-notes`} className="text-sm font-medium">
                  Speaker notes
                </label>
                <textarea id={`slide-${i}-notes`} rows={2} value={s.notes} onChange={(e) => edit(i, { notes: e.target.value })} className={area} />
              </li>
            ))}
          </ol>
          <div>
            <Button type="button" onClick={() => setOutline({ ...outline, slides: [...outline.slides, { title: 'New slide', bullets: ['First point'], notes: '' }] })} className={secondary}>
              Add a slide
            </Button>
          </div>
          {outline.references.length > 0 && (
            <div className="text-sm text-graphite">
              <p className="font-medium text-ink">References slide (from the papers found)</p>
              <ul className="mt-1 list-disc pl-5">
                {outline.references.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          )}
          <fieldset className="flex flex-wrap gap-4">
            <legend className="mb-1 text-sm font-medium">Slide style</legend>
            {(['light', 'navy'] as const).map((t) => (
              <label key={t} className="flex items-center gap-2">
                <input type="radio" name="theme" value={t} checked={theme === t} onChange={() => setTheme(t)} />
                {t === 'light' ? 'Light (white slides)' : 'Navy (dark slides)'}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-4">
            <Button type="button" onClick={build} disabled={busy !== null || outline.slides.length === 0}>
              {busy === 'build' ? 'Starting…' : 'Build PowerPoint'}
            </Button>
            {notice && (
              <p role="status" className="text-sm text-graphite">
                {notice}
              </p>
            )}
          </div>
        </div>
      )}
      {error && <Alert>{error}</Alert>}
    </section>
  );
}

// ── Research ─────────────────────────────────────────────────────────────────
type Paper = { n: number; title: string; authors: string[]; year: number | null; venue: string | null; url: string | null; peerReviewed: boolean; citedBy: number };
type Sourced = { point: string; sources: number[] };
type Research = { papers: Paper[]; summary: { overview: string; findings: Sourced[]; gaps: Sourced[] } | null; basis: string; note?: string };

function SourcedList({ title, items }: { title: string; items: Sourced[] }) {
  if (!items.length) return null;
  return (
    <>
      <h4 className="font-semibold">{title}</h4>
      <ul className="list-disc pl-5">
        {items.map((f) => (
          <li key={f.point}>
            {f.point} <span className="tabular text-graphite">{f.sources.map((n) => `[${n}]`).join(' ')}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

export function ResearchStudio({ ai, onJob, onSlides }: { ai: boolean; onJob: (j: Job) => void; onSlides: (seed: Seed) => void }) {
  const [question, setQuestion] = useState('');
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useJob(jobId);
  const working = job !== null && pending(job);
  const result = job?.status === 'SUCCEEDED' ? (job.result as Research) : null;

  async function search(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const j = await post<Job>('/ai/research-jobs', { question });
      setJobId(j.id);
      onJob(j);
    } catch (err) {
      setError(message(err, 'Could not start the search.'));
    }
  }

  return (
    <section aria-labelledby="research-heading" className={card}>
      <div>
        <h2 id="research-heading" className="text-2xl font-semibold text-navy">
          Research
        </h2>
        <p className="mt-1 text-sm text-graphite">Finds published papers through OpenAlex. {ai ? 'AI then summarises them, citing only the papers found.' : 'AI summaries are off until the operator configures AI.'}</p>
      </div>
      <form onSubmit={search} className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <Field label="Research question or topic" id="research-q" value={question} onChange={(e) => setQuestion(e.target.value)} required minLength={5} maxLength={300} placeholder="e.g. graph neural networks for traffic prediction" />
        </div>
        <Button type="submit" disabled={working}>
          {working ? 'Searching…' : 'Search papers'}
        </Button>
      </form>
      {error && <Alert>{error}</Alert>}
      {job?.status === 'FAILED' && <Alert>{job.error}</Alert>}
      {working && (
        <p role="status" className="text-graphite">
          Searching papers{ai ? ' and writing the summary' : ''}…
        </p>
      )}
      {result && (
        <div className="grid gap-5 border-t border-grey-200 pt-5">
          {result.note && <Alert tone="info">{result.note}</Alert>}
          {result.summary && (
            <div className="grid gap-3">
              <h3 className="text-lg font-semibold">Summary</h3>
              <p>{result.summary.overview}</p>
              <SourcedList title="Findings" items={result.summary.findings} />
              <SourcedList title="Open questions and gaps" items={result.summary.gaps} />
              <p className="text-sm text-graphite">{result.basis}</p>
            </div>
          )}
          {result.papers.length > 0 && (
            <div className="grid gap-3">
              <h3 className="text-lg font-semibold">Papers found</h3>
              <ol className="grid gap-3">
                {result.papers.map((p) => (
                  <li key={p.n} className="grid gap-1">
                    <p>
                      <span className="tabular text-graphite">[{p.n}]</span>{' '}
                      {p.url ? (
                        <a href={p.url} target="_blank" rel="noreferrer noopener" className="font-medium text-steel underline underline-offset-4">
                          {p.title}
                        </a>
                      ) : (
                        <span className="font-medium">{p.title}</span>
                      )}{' '}
                      <span className={`ml-1 rounded-control px-1.5 py-0.5 text-xs font-semibold ${p.peerReviewed ? 'bg-sky text-navy' : 'bg-orange text-ink'}`}>{p.peerReviewed ? 'Peer-reviewed' : 'Preprint'}</span>
                    </p>
                    <p className="text-sm text-graphite">{[p.authors.slice(0, 3).join(', ') + (p.authors.length > 3 ? ' et al.' : ''), p.year, p.venue, `cited by ${p.citedBy}`].filter(Boolean).join(' · ')}</p>
                  </li>
                ))}
              </ol>
              {ai && jobId && (
                <div>
                  <Button type="button" onClick={() => onSlides({ topic: question, researchJobId: jobId })} className={secondary}>
                    Make slides from these papers
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

// ── History ──────────────────────────────────────────────────────────────────
const KIND = { EXCEL: 'Excel', PRESENTATION: 'Slides', RESEARCH: 'Research' } as const;
const STATUS = { QUEUED: 'Waiting', RUNNING: 'Working…', SUCCEEDED: 'Ready', FAILED: 'Failed' } as const;

export function JobHistory({ jobs }: { jobs: Job[] }) {
  if (!jobs.length) return <p className="text-graphite">Nothing generated yet.</p>;
  return (
    <ul className="divide-y divide-grey-200 rounded-card border border-grey-200 bg-white">
      {jobs.map((j) => (
        <li key={j.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="font-medium">{j.title}</p>
            <p className="text-sm text-graphite">
              {KIND[j.kind]} · {new Date(j.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · <span className={j.status === 'FAILED' ? 'font-semibold text-ink' : ''}>{STATUS[j.status]}</span>
              {j.error && <span className="block">{j.error}</span>}
            </p>
          </div>
          {j.status === 'SUCCEEDED' && j.fileName && (
            // Same-origin link, so the session cookie goes with it and the browser downloads the file.
            <a href={`/api/v1/ai/jobs/${j.id}/download`} className="inline-flex h-10 items-center rounded-control border border-grey-300 bg-white px-4 text-sm font-semibold hover:bg-grey-100">
              Download<span className="sr-only"> {j.fileName}</span>
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}
