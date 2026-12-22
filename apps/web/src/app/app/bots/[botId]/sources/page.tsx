'use client';

/**
 * docs/09 § Bots → Sources: "add website/url/file/text/Q&A; progress with per-page status;
 * retrain; delete; fair-use meter."
 *
 * The list polls while anything is still working. A source moves through queued → crawling →
 * parsing → embedding → ready across several queues and several minutes, and a page that
 * shows "queued" until you reload is the single most alarming thing this screen can do. The
 * poll stops the moment every source is settled, so an idle tab costs nothing.
 */
import { useEffect, useMemo, useState } from 'react';

import { useBot } from '@/components/BotWorkspace';
import {
  Badge,
  Button,
  Card,
  Cell,
  EmptyState,
  ErrorNote,
  Field,
  Loading,
  Row,
  Select,
  Table,
  TextArea,
  TextInput,
  Toggle,
  useToast,
} from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction, useResource } from '@/lib/api/useApi';
import type { FairUseReport, SourceSummary } from '@/lib/bots/types';

const WORKING = new Set(['queued', 'crawling', 'parsing', 'embedding']);
const POLL_MS = 3000;

const STATUS_TONE: Record<string, 'neutral' | 'success' | 'warning' | 'danger' | 'accent'> = {
  ready: 'success',
  error: 'danger',
  paused: 'warning',
  queued: 'neutral',
  crawling: 'accent',
  parsing: 'accent',
  embedding: 'accent',
};

type SourceKind = 'website' | 'url' | 'text' | 'qna' | 'file';

export default function SourcesPage() {
  const { bot, reload: reloadBot } = useBot();
  const toast = useToast();
  const sources = useResource<{ sources: SourceSummary[]; fairUse: FairUseReport }>(
    `/api/v1/bots/${bot.id}/sources`,
  );
  const { busy, error, run } = useAction();

  const [kind, setKind] = useState<SourceKind>('website');
  const [startUrl, setStartUrl] = useState('');
  const [maxPages, setMaxPages] = useState('50');
  const [render, setRender] = useState(false);
  const [text, setText] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [file, setFile] = useState<File | null>(null);

  const rows = sources.data?.sources ?? [];
  const working = useMemo(() => rows.some((source) => WORKING.has(source.status)), [rows]);

  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => {
      sources.reload();
      // Chunk totals live on the bot, so the header's numbers move with the list.
      reloadBot();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [working, sources, reloadBot]);

  const missingEmbeddingKey = bot.embeddingKeyId === null;

  async function addSource(): Promise<void> {
    const body =
      kind === 'website'
        ? {
            type: 'website',
            startUrl,
            render,
            respectRobots: true,
            maxPages: Number(maxPages) || 50,
            includePatterns: [],
            excludePatterns: [],
          }
        : kind === 'url'
          ? { type: 'url', url: startUrl, render }
          : kind === 'text'
            ? { type: 'text', text }
            : { type: 'qna', question, answer };

    const created = await run(() =>
      apiFetch(`/api/v1/bots/${bot.id}/sources`, { method: 'POST', body: JSON.stringify(body) }),
    );
    if (created) {
      toast('Source added — it will start indexing shortly');
      setStartUrl('');
      setText('');
      setQuestion('');
      setAnswer('');
      sources.reload();
    }
  }

  async function uploadFile(): Promise<void> {
    if (!file) return;
    const form = new FormData();
    form.set('file', file);

    const uploaded = await run(async (): Promise<{ source: SourceSummary }> => {
      // FormData sets its own multipart boundary, so this one call cannot go through
      // apiFetch, which forces a JSON content-type. The CSRF header still has to be here.
      const csrf =
        document.cookie
          .split('; ')
          .find((part) => part.startsWith('_cn_csrf='))
          ?.slice('_cn_csrf='.length) ?? '';
      const response = await fetch(`/api/v1/bots/${bot.id}/sources/upload`, {
        method: 'POST',
        headers: { 'x-cn-csrf': decodeURIComponent(csrf) },
        credentials: 'same-origin',
        body: form,
      });
      if (!response.ok) {
        const problem = (await response.json().catch(() => ({}))) as { title?: string };
        throw new Error(problem.title ?? `Upload failed with ${String(response.status)}`);
      }
      return (await response.json()) as { source: SourceSummary };
    });

    if (uploaded) {
      toast('File uploaded — scanning and parsing now');
      setFile(null);
      sources.reload();
    }
  }

  async function resync(sourceId: string): Promise<void> {
    const done = await run(() =>
      apiFetch(`/api/v1/bots/${bot.id}/sources/${sourceId}/resync`, { method: 'POST' }),
    );
    if (done) {
      toast('Re-syncing');
      sources.reload();
    }
  }

  async function remove(sourceId: string): Promise<void> {
    const done = await run(() =>
      apiFetch(`/api/v1/bots/${bot.id}/sources/${sourceId}`, { method: 'DELETE' }),
    );
    if (done !== null) {
      toast('Source deleted');
      sources.reload();
      reloadBot();
    }
  }

  const fairUse = sources.data?.fairUse;

  return (
    <div className="flex flex-col gap-6">
      {missingEmbeddingKey && (
        <div
          className="rounded-[var(--radius-card)] border px-3 py-2 text-xs"
          style={{ borderColor: 'var(--cn-warning)', color: 'var(--cn-warning-text)' }}
        >
          This bot has no embedding key, so nothing you add here can be indexed. Connect one in this
          bot&apos;s Settings tab first.
        </div>
      )}

      <Card
        title="Add content"
        description="Everything this bot knows comes from here. A website crawl is the usual starting point."
      >
        <div className="flex flex-col gap-4">
          <Field label="Type">
            {({ id }) => (
              <Select
                id={id}
                value={kind}
                onChange={(event) => setKind(event.target.value as SourceKind)}
              >
                <option value="website">Website crawl</option>
                <option value="url">Single page</option>
                <option value="file">File (PDF, DOCX, CSV, TXT, MD)</option>
                <option value="text">Pasted text</option>
                <option value="qna">Question and answer</option>
              </Select>
            )}
          </Field>

          {(kind === 'website' || kind === 'url') && (
            <>
              <Field label={kind === 'website' ? 'Start URL' : 'Page URL'}>
                {({ id }) => (
                  <TextInput
                    id={id}
                    type="url"
                    required
                    placeholder="https://example.com"
                    value={startUrl}
                    onChange={(event) => setStartUrl(event.target.value)}
                  />
                )}
              </Field>
              {kind === 'website' && (
                <Field label="Page budget" hint="The crawl stops here, or at your plan's limit.">
                  {({ id, describedBy }) => (
                    <TextInput
                      id={id}
                      aria-describedby={describedBy}
                      type="number"
                      min={1}
                      max={50000}
                      value={maxPages}
                      onChange={(event) => setMaxPages(event.target.value)}
                    />
                  )}
                </Field>
              )}
              <Toggle
                label="Render JavaScript"
                hint="Slower. Only needed if the page is empty without it — we fall back automatically."
                checked={render}
                onChange={setRender}
              />
            </>
          )}

          {kind === 'file' && (
            <Field label="File" hint="Scanned for viruses before it is parsed.">
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  type="file"
                  className="text-xs"
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                />
              )}
            </Field>
          )}

          {kind === 'text' && (
            <Field label="Text">
              {({ id }) => (
                <TextArea
                  id={id}
                  rows={6}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="Paste anything this bot should know."
                />
              )}
            </Field>
          )}

          {kind === 'qna' && (
            <>
              <Field label="Question">
                {({ id }) => (
                  <TextInput
                    id={id}
                    value={question}
                    onChange={(event) => setQuestion(event.target.value)}
                    placeholder="Do you offer refunds?"
                  />
                )}
              </Field>
              <Field
                label="Answer"
                hint="A Q&A is authoritative: it outranks crawled pages on the same question."
              >
                {({ id, describedBy }) => (
                  <TextArea
                    id={id}
                    aria-describedby={describedBy}
                    rows={4}
                    value={answer}
                    onChange={(event) => setAnswer(event.target.value)}
                  />
                )}
              </Field>
            </>
          )}

          {error !== null && <ErrorNote message={error} />}

          <div>
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => void (kind === 'file' ? uploadFile() : addSource())}
            >
              {busy ? 'Adding…' : 'Add source'}
            </Button>
          </div>
        </div>
      </Card>

      {fairUse !== undefined && fairUse.status !== 'ok' && (
        <div
          className="rounded-[var(--radius-card)] border px-3 py-2 text-xs"
          style={{
            borderColor: fairUse.status === 'exceeded' ? 'var(--cn-danger)' : 'var(--cn-warning)',
            color:
              fairUse.status === 'exceeded' ? 'var(--cn-danger-text)' : 'var(--cn-warning-text)',
          }}
        >
          {fairUse.message ?? 'You are close to your plan’s content allowance.'}
        </div>
      )}

      <Card
        title="Sources"
        description={
          working ? 'Indexing — this page updates itself.' : 'Everything this bot has learned.'
        }
        actions={
          <Button onClick={() => sources.reload()} disabled={sources.loading}>
            Refresh
          </Button>
        }
      >
        {sources.error !== null && <ErrorNote message={sources.error} />}
        {sources.loading && rows.length === 0 && <Loading label="Loading sources" />}

        {!sources.loading && rows.length === 0 && (
          <EmptyState
            title="Nothing indexed yet"
            description="Add your website above. Once it finishes indexing, try the bot in the Playground tab."
          />
        )}

        {rows.length > 0 && (
          <Table headers={['Source', 'Status', 'Pages', 'Chunks', '']}>
            {rows.map((source) => (
              <Row key={source.id}>
                <Cell>
                  <p className="font-medium">{source.title ?? source.type}</p>
                  <p className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
                    {source.type}
                    {source.error !== null && ` · ${source.error}`}
                  </p>
                </Cell>
                <Cell>
                  <Badge tone={STATUS_TONE[source.status] ?? 'neutral'}>{source.status}</Badge>
                </Cell>
                <Cell numeric>
                  {source.pagesTotal > 0
                    ? `${String(source.pages)}/${String(source.pagesTotal)}`
                    : String(source.pages)}
                </Cell>
                <Cell numeric>{source.chunks}</Cell>
                <Cell>
                  <div className="flex gap-1">
                    <Button onClick={() => void resync(source.id)} disabled={busy}>
                      Re-sync
                    </Button>
                    <Button
                      variant="danger"
                      disabled={busy}
                      onClick={() => {
                        if (
                          confirm(
                            `Delete “${source.title ?? source.type}” and everything it taught this bot?`,
                          )
                        ) {
                          void remove(source.id);
                        }
                      }}
                    >
                      Delete
                    </Button>
                  </div>
                </Cell>
              </Row>
            ))}
          </Table>
        )}
      </Card>
    </div>
  );
}
