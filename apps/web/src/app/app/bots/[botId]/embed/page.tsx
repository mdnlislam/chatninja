'use client';

/**
 * docs/09 § Bots → Embed: "script snippet, origin allow-list, theme editor with live
 * preview (colors, position, launcher, badge), hosted page link, iframe snippet."
 *
 * The live preview is the real widget, mounted from the real `cn.js`, not a mock: a preview
 * that is a separate rendering of the same intent drifts, and the one thing this screen must
 * be trusted about is what the visitor will actually see. Theme changes are saved first,
 * then the preview is remounted — so what is on screen is always what is stored.
 */
import { useCallback, useEffect, useState } from 'react';

import { useBot } from '@/components/BotWorkspace';
import {
  Button,
  Card,
  ErrorNote,
  Field,
  Select,
  TextArea,
  TextInput,
  Toggle,
  useToast,
} from '@/components/ui';
import { apiFetch } from '@/lib/api/client';
import { useAction } from '@/lib/api/useApi';
import type { BotSummary } from '@/lib/bots/types';

function Snippet({ label, value }: { label: string; value: string }) {
  const toast = useToast();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium">{label}</span>
        <Button
          onClick={() => {
            void navigator.clipboard.writeText(value).then(
              () => toast('Copied'),
              () => toast('Could not copy — select it instead', 'error'),
            );
          }}
        >
          Copy
        </Button>
      </div>
      <pre
        className="overflow-x-auto rounded-[var(--radius-card)] border p-3 text-2xs"
        style={{ borderColor: 'var(--cn-border)', background: 'var(--cn-bg-subtle)' }}
      >
        <code>{value}</code>
      </pre>
    </div>
  );
}

export default function EmbedPage() {
  const { bot, setBot } = useBot();
  const toast = useToast();
  const { busy, error, run } = useAction();

  const [theme, setTheme] = useState(bot.theme);
  const [badgeVisible, setBadgeVisible] = useState(bot.badgeVisible);
  const [origins, setOrigins] = useState(bot.allowedOrigins.join('\n'));
  const [previewNonce, setPreviewNonce] = useState(0);

  const origin = typeof window === 'undefined' ? '' : window.location.origin;

  const snippet = `<script>window.CN_BOT_ID="${bot.id}";</script>
<script async src="${origin}/widget/v1/cn.js"></script>`;

  const iframeSnippet = `<iframe
  src="${origin}/b/<your-account-slug>/${bot.slug}"
  style="width:100%;height:640px;border:0"
  allow="clipboard-write"
  title="${bot.name}"
></iframe>`;

  /*
   * The preview is an iframe on our own origin so the widget's origin allow-list applies to
   * it exactly as it will to the customer's site. `srcdoc` would make the frame's origin
   * opaque ("null"), which the allow-list correctly refuses — so a preview built that way
   * would show nothing the moment a customer sets an allow-list, which is precisely when
   * they most want to look at it.
   */
  const previewSrc = `/preview/${bot.id}?v=${String(previewNonce)}`;

  const remount = useCallback(() => setPreviewNonce((value) => value + 1), []);

  useEffect(() => {
    remount();
  }, [bot.theme, bot.badgeVisible, remount]);

  async function save(): Promise<void> {
    const result = await run(() =>
      apiFetch<{ bot: BotSummary }>(`/api/v1/bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          theme,
          badgeVisible,
          allowedOrigins: origins
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line !== ''),
        }),
      }),
    );
    if (result) {
      setBot(result.bot);
      toast('Embed settings saved');
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Install"
        description="Paste this just before the closing </body> tag on every page you want the widget on."
      >
        <Snippet label="Script snippet" value={snippet} />
        <Snippet label="Iframe (hosted page)" value={iframeSnippet} />
        <p className="text-2xs" style={{ color: 'var(--cn-fg-muted)' }}>
          The hosted page lives at{' '}
          <code>
            {origin}/b/&lt;account-slug&gt;/{bot.slug}
          </code>{' '}
          and needs the bot to be published.
        </p>
      </Card>

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <Card title="Appearance" description="Saved changes appear in the preview beside this.">
          <Field label="Accent colour">
            {({ id }) => (
              <div className="flex gap-2">
                <input
                  id={id}
                  type="color"
                  value={theme.accent}
                  onChange={(event) => setTheme({ ...theme, accent: event.target.value })}
                  className="h-9 w-12 rounded-[var(--radius-control)] border"
                  style={{ borderColor: 'var(--cn-border)' }}
                />
                <TextInput
                  aria-label="Accent colour hex"
                  value={theme.accent}
                  pattern="#[0-9a-fA-F]{6}"
                  onChange={(event) => setTheme({ ...theme, accent: event.target.value })}
                />
              </div>
            )}
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Colour mode">
              {({ id }) => (
                <Select
                  id={id}
                  value={theme.mode}
                  onChange={(event) =>
                    setTheme({ ...theme, mode: event.target.value as typeof theme.mode })
                  }
                >
                  <option value="auto">Match the visitor</option>
                  <option value="light">Always light</option>
                  <option value="dark">Always dark</option>
                </Select>
              )}
            </Field>

            <Field label="Position">
              {({ id }) => (
                <Select
                  id={id}
                  value={theme.position}
                  onChange={(event) =>
                    setTheme({ ...theme, position: event.target.value as typeof theme.position })
                  }
                >
                  <option value="bottom-right">Bottom right</option>
                  <option value="bottom-left">Bottom left</option>
                </Select>
              )}
            </Field>

            <Field label="Launcher">
              {({ id }) => (
                <Select
                  id={id}
                  value={theme.launcher}
                  onChange={(event) =>
                    setTheme({ ...theme, launcher: event.target.value as typeof theme.launcher })
                  }
                >
                  <option value="circle">Circle</option>
                  <option value="pill">Pill with a label</option>
                </Select>
              )}
            </Field>

            <Field label="Launcher label" hint="Pill only.">
              {({ id, describedBy }) => (
                <TextInput
                  id={id}
                  aria-describedby={describedBy}
                  maxLength={40}
                  value={theme.launcherLabel}
                  disabled={theme.launcher !== 'pill'}
                  onChange={(event) => setTheme({ ...theme, launcherLabel: event.target.value })}
                />
              )}
            </Field>

            <Field label="Horizontal offset (px)">
              {({ id }) => (
                <TextInput
                  id={id}
                  type="number"
                  min={0}
                  max={200}
                  value={theme.offsetX}
                  onChange={(event) => setTheme({ ...theme, offsetX: Number(event.target.value) })}
                />
              )}
            </Field>

            <Field label="Vertical offset (px)">
              {({ id }) => (
                <TextInput
                  id={id}
                  type="number"
                  min={0}
                  max={200}
                  value={theme.offsetY}
                  onChange={(event) => setTheme({ ...theme, offsetY: Number(event.target.value) })}
                />
              )}
            </Field>
          </div>

          <Toggle
            label="Hide on small screens"
            hint="The widget takes the whole screen on mobile; some sites would rather it did not appear there."
            checked={theme.hideOnMobile}
            onChange={(next) => setTheme({ ...theme, hideOnMobile: next })}
          />

          <Toggle
            label="Show “Powered by Chat Ninja”"
            hint="Removing the badge needs the Pro plan or above. Nothing about the bot changes either way."
            checked={badgeVisible}
            onChange={setBadgeVisible}
          />

          <Field
            label="Allowed origins"
            hint="One per line, e.g. https://example.com or https://*.example.com. Leave empty to allow any site."
          >
            {({ id, describedBy }) => (
              <TextArea
                id={id}
                aria-describedby={describedBy}
                rows={3}
                value={origins}
                onChange={(event) => setOrigins(event.target.value)}
              />
            )}
          </Field>

          {error !== null && <ErrorNote message={error} />}

          <div className="flex justify-end">
            <Button variant="primary" disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save appearance'}
            </Button>
          </div>
        </Card>

        <Card title="Preview" description="The real widget, on a blank page.">
          <iframe
            key={previewNonce}
            src={previewSrc}
            title="Widget preview"
            className="h-[28rem] w-full rounded-[var(--radius-card)] border"
            style={{ borderColor: 'var(--cn-border)' }}
          />
        </Card>
      </div>
    </div>
  );
}
