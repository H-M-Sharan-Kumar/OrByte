'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExcelStudio, JobHistory, PresentationStudio, ResearchStudio, pending, type Allocation, type Job, type Seed } from '@/components/studio';
import { Alert } from '@/components/ui';
import { ApiError, api } from '@/lib/api';

type Status = { aiConfigured: boolean; templates: { id: string; description: string }[] };

export default function StudioPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [seed, setSeed] = useState<Seed | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => api<Job[]>('/ai/jobs').then(setJobs).catch(() => undefined), []);

  useEffect(() => {
    Promise.all([api<Status>('/ai/status'), api<{ allocations: Allocation[] }>('/faculty/me/academic-context'), api<Job[]>('/ai/jobs')])
      .then(([s, ctx, j]) => {
        setStatus(s);
        setAllocations(ctx.allocations);
        setJobs(j);
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load the studio.'));
  }, []);

  // Keep the file list fresh while anything is still being built.
  const busy = jobs.some(pending);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(refresh, 2000);
    return () => clearInterval(t);
  }, [busy, refresh]);

  const onJob = (j: Job) => setJobs((all) => [j, ...all.filter((x) => x.id !== j.id)]);

  return (
    <div className="grid gap-8">
      <header>
        <h1 className="text-4xl font-semibold tracking-tight text-navy">AI Studio</h1>
        <p className="mt-1 text-graphite">Workbooks from your records, lecture slides and paper searches. Student names and records are never sent to the AI.</p>
      </header>
      {error && <Alert>{error}</Alert>}
      {!status && !error && (
        <p role="status" className="text-graphite">
          Loading…
        </p>
      )}
      {status && (
        <>
          <ExcelStudio ai={status.aiConfigured} templates={status.templates} allocations={allocations} onJob={onJob} />
          <PresentationStudio ai={status.aiConfigured} allocations={allocations} seed={seed} onJob={onJob} />
          <ResearchStudio ai={status.aiConfigured} onJob={onJob} onSlides={setSeed} />
          <section aria-labelledby="files-heading" className="grid gap-3">
            <h2 id="files-heading" className="text-2xl font-semibold text-navy">
              Your files
            </h2>
            <JobHistory jobs={jobs} />
          </section>
        </>
      )}
    </div>
  );
}
