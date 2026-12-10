import { BACKEND_SERVICE_NAME, I18N_RESOURCES, type HealthResponse } from '@ssanta/shared';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import {
  HEALTH_REQUEST_TIMEOUT_MS,
  fetchHealthStatus,
  type HealthFetcher,
} from '../src/adapters/health-client';
import { createWebI18n } from '../src/adapters/i18n';

const SAMPLE_HEALTH: HealthResponse = {
  status: 'ok',
  service: BACKEND_SERVICE_NAME,
  timestamp: '2026-12-10T18:30:00.000Z',
};
const en = I18N_RESOURCES.en.translation;
const ru = I18N_RESOURCES.ru.translation;

function renderShell(healthFetcher: HealthFetcher, initialLocale = 'en') {
  return render(
    <I18nextProvider i18n={createWebI18n(initialLocale)}>
      <App healthFetcher={healthFetcher} />
    </I18nextProvider>,
  );
}

function createAbortAwareFetch(onSignal?: (signal: AbortSignal) => void): typeof fetch {
  return vi.fn<typeof fetch>((_input, init) => {
    const signal = init?.signal;
    if (signal) {
      onSignal?.(signal);
    }
    return new Promise<Response>((_resolve, reject) => {
      const rejectAborted = (): void => {
        reject(new DOMException('Request aborted', 'AbortError'));
      };
      if (signal?.aborted) {
        rejectAborted();
        return;
      }
      signal?.addEventListener('abort', rejectAborted, { once: true });
    });
  });
}

describe('BootstrapShellPage localization', () => {
  it('renders English copy and switches live to Russian updating text, lang, and title', async () => {
    const user = userEvent.setup();
    renderShell(vi.fn<HealthFetcher>().mockResolvedValue(SAMPLE_HEALTH), 'en');

    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe(en.app.title);
    expect(screen.getByRole('heading', { name: en.app.title })).toBeInTheDocument();
    expect(screen.getByText(en.app.milestoneNotice)).toBeInTheDocument();
    await screen.findByText(en.health.healthy);

    const ruButton = screen.getByRole('button', { name: en.language.ru });
    expect(ruButton).toHaveAttribute('aria-pressed', 'false');
    await user.click(ruButton);

    expect(document.documentElement.lang).toBe('ru');
    expect(document.title).toBe(ru.app.title);
    expect(ruButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: ru.app.title })).toBeInTheDocument();
    expect(screen.getByText(ru.app.subtitle)).toBeInTheDocument();
    expect(screen.getByText(ru.health.healthy)).toBeInTheDocument();
  });

  it('falls back to English for unsupported locales such as fr-FR', async () => {
    renderShell(vi.fn<HealthFetcher>().mockResolvedValue(SAMPLE_HEALTH), 'fr-FR');

    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe(en.app.title);
    expect(screen.getByRole('heading', { name: en.app.title })).toBeInTheDocument();
    await screen.findByText(en.health.healthy);
  });
});

describe('BootstrapShellPage health states', () => {
  it('transitions from loading to healthy and supports manual refresh', async () => {
    const user = userEvent.setup();
    let resolveFirst: ((value: HealthResponse) => void) | undefined;
    const updatedHealth: HealthResponse = {
      ...SAMPLE_HEALTH,
      timestamp: '2026-12-10T19:45:00.000Z',
    };
    const healthFetcher = vi
      .fn<HealthFetcher>()
      .mockImplementationOnce(
        () =>
          new Promise<HealthResponse>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(updatedHealth);

    renderShell(healthFetcher);
    expect(screen.getByText(en.health.loading)).toBeInTheDocument();

    resolveFirst?.(SAMPLE_HEALTH);
    const formatTime = (iso: string) =>
      new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(
        new Date(iso),
      );

    await screen.findByText(en.health.healthy);
    expect(screen.getByText(BACKEND_SERVICE_NAME)).toBeInTheDocument();
    expect(screen.getByText(formatTime(SAMPLE_HEALTH.timestamp))).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: en.health.refreshAction }));
    await screen.findByText(formatTime(updatedHealth.timestamp));
    expect(healthFetcher).toHaveBeenCalledTimes(2);
  });

  it('shows sanitized unreachable state without raw error text and recovers on retry', async () => {
    const user = userEvent.setup();
    const healthFetcher = vi
      .fn<HealthFetcher>()
      .mockRejectedValueOnce(new Error('Network offline'))
      .mockResolvedValueOnce(SAMPLE_HEALTH);
    renderShell(healthFetcher);

    await screen.findByText(en.health.unreachable);
    expect(screen.queryByText(/Network offline/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: en.health.retryAction }));
    await screen.findByText(en.health.healthy);
    expect(screen.getByText(BACKEND_SERVICE_NAME)).toBeInTheDocument();
    expect(healthFetcher).toHaveBeenCalledTimes(2);
  });

  it('transitions to error state when fetcher rejects with a non-cancelled AbortError', async () => {
    const healthFetcher = vi
      .fn<HealthFetcher>()
      .mockRejectedValueOnce(new DOMException('Timeout abort', 'AbortError'));
    renderShell(healthFetcher);

    await screen.findByText(en.health.unreachable);
    expect(screen.queryByText(/Timeout abort/i)).not.toBeInTheDocument();
  });

  it('aborts an in-flight health request when unmounted', async () => {
    let capturedSignal: AbortSignal | undefined;
    const { unmount } = renderShell(
      vi.fn((signal) => {
        capturedSignal = signal;
        return new Promise<HealthResponse>(() => {});
      }),
    );

    await waitFor(() => expect(capturedSignal).toBeDefined());
    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
  });
});

describe('fetchHealthStatus contract and abort behavior', () => {
  it('parses valid health responses and rejects non-2xx or invalid payloads', async () => {
    const okFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify(SAMPLE_HEALTH), { status: 200 }));
    await expect(fetchHealthStatus(undefined, okFetch)).resolves.toEqual(SAMPLE_HEALTH);

    const errFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
    await expect(fetchHealthStatus(undefined, errFetch)).rejects.toThrow();

    const extraFieldFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ ...SAMPLE_HEALTH, version: '1.0.0' }), { status: 200 }),
      );
    await expect(fetchHealthStatus(undefined, extraFieldFetch)).rejects.toThrow();
  });

  it('aborts cleanly when the caller signal aborts', async () => {
    const callerController = new AbortController();
    let forwardedSignal: AbortSignal | undefined;
    const hangingFetch = createAbortAwareFetch((signal) => {
      forwardedSignal = signal;
    });

    const pending = fetchHealthStatus(callerController.signal, hangingFetch);
    expect(forwardedSignal?.aborted).toBe(false);
    callerController.abort();

    await expect(pending).rejects.toThrow(/aborted/i);
    expect(forwardedSignal?.aborted).toBe(true);
  });

  it('aborts cleanly and rejects with a timeout error when request exceeds timeout', async () => {
    vi.useFakeTimers();
    try {
      let forwardedSignal: AbortSignal | undefined;
      const hangingFetch = createAbortAwareFetch((signal) => {
        forwardedSignal = signal;
      });

      const pending = fetchHealthStatus(undefined, hangingFetch);
      const assertion = expect(pending).rejects.toThrow('Health request timed out');
      await vi.advanceTimersByTimeAsync(HEALTH_REQUEST_TIMEOUT_MS);
      await assertion;
      expect(forwardedSignal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
