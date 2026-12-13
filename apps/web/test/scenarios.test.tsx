import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../src/components/ui/Toast';
import { ScenariosPage } from '../src/pages/ScenariosPage';
import { apiClient } from '../src/api/client';
import type { ScenarioResponse, ScenarioValidationResult } from '../src/types/api';

const mockScenarios: ScenarioResponse[] = [
  {
    id: 'clean_baseline',
    name: 'Clean Baseline (Scenario A)',
    description: 'Direct and uncorrupted baseline measurements.',
    category: 'latency',
    version: '1.0.0',
    isBuiltIn: true,
    engine: 'toxiproxy',
    requiredCapabilities: ['latency'],
    target: { type: 'http', path: '/api/demo', method: 'GET' },
    faults: [],
    requestCount: 10,
    requestTimeoutMs: 5000,
    maxDurationMs: 30000,
    expectedBehavior: '100% successful HTTP 200 responses with ~2-5ms median round-trip latency.',
    suggestedProcedure: 'Run before any faulted experiment.',
    safetyConstraints: ['Safe read-only probe', 'Deterministic local target'],
    tags: ['baseline', 'clean'],
    editableParameters: {
      requestCount: {
        name: 'requestCount',
        label: 'Request Count',
        type: 'number',
        min: 1,
        max: 100,
        default: 10,
        description: 'Total number of probe requests',
      },
    },
    isAvailable: true,
    engineStatus: 'healthy',
  },
  {
    id: 'added_latency',
    name: 'Added Latency (Scenario B)',
    description: 'Deterministic +150ms downstream latency injection.',
    category: 'latency',
    version: '1.0.0',
    isBuiltIn: true,
    engine: 'toxiproxy',
    requiredCapabilities: ['latency'],
    target: { type: 'http', path: '/api/demo', method: 'GET' },
    faults: [{ type: 'latency', latencyMs: 150, stream: 'downstream' }],
    requestCount: 10,
    requestTimeoutMs: 5000,
    maxDurationMs: 60000,
    expectedBehavior: 'Requests take 150ms longer than baseline.',
    suggestedProcedure: 'Compare median RTT against clean baseline.',
    safetyConstraints: ['Deterministic local target'],
    tags: ['latency', 'delay'],
    editableParameters: {
      latencyMs: {
        name: 'latencyMs',
        label: 'Latency (ms)',
        type: 'number',
        min: 0,
        max: 30000,
        default: 150,
        unit: 'ms',
        description: 'Downstream added latency',
      },
    },
    isAvailable: true,
    engineStatus: 'healthy',
  },
  {
    id: 'bandwidth_limit',
    name: 'Bandwidth Limitation (Scenario E)',
    description: 'Restricts downstream throughput to 256 kbps.',
    category: 'bandwidth',
    version: '1.0.0',
    isBuiltIn: true,
    engine: 'toxiproxy',
    requiredCapabilities: ['bandwidth'],
    target: { type: 'http', path: '/api/large?sizeKb=64', method: 'GET' },
    faults: [{ type: 'bandwidth', rateKbps: 256, stream: 'downstream' }],
    requestCount: 5,
    requestTimeoutMs: 10000,
    maxDurationMs: 60000,
    expectedBehavior: 'Transfer duration increases proportional to payload size.',
    suggestedProcedure: 'Observe transmission time of 64KB payload.',
    safetyConstraints: ['Bounded 64KB payload'],
    tags: ['bandwidth', 'throughput'],
    editableParameters: {},
    isAvailable: true,
    engineStatus: 'healthy',
  },
];

const renderWithProviders = (ui: React.ReactElement) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>{ui}</BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
};

describe('Scenario Library Web Dashboard Suite (Step 12)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders scenario catalog with category tabs and cards', async () => {
    vi.spyOn(apiClient, 'listScenarios').mockResolvedValue(mockScenarios);

    renderWithProviders(<ScenariosPage />);

    expect(screen.getByText('Scenario Library')).toBeInTheDocument();
    expect(screen.getByText('Immutable Catalog')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Clean Baseline (Scenario A)')).toBeInTheDocument();
      expect(screen.getByText('Added Latency (Scenario B)')).toBeInTheDocument();
      expect(screen.getByText('Bandwidth Limitation (Scenario E)')).toBeInTheDocument();
    });
  });

  it('filters scenarios by search input', async () => {
    vi.spyOn(apiClient, 'listScenarios').mockResolvedValue(mockScenarios);

    renderWithProviders(<ScenariosPage />);

    await waitFor(() => {
      expect(screen.getByText('Clean Baseline (Scenario A)')).toBeInTheDocument();
    });

    const searchInput = screen.getByPlaceholderText(/Search scenarios/i);
    fireEvent.change(searchInput, { target: { value: 'Bandwidth' } });

    expect(screen.getByText('Bandwidth Limitation (Scenario E)')).toBeInTheDocument();
    expect(screen.queryByText('Clean Baseline (Scenario A)')).not.toBeInTheDocument();
  });

  it('opens configuration modal and triggers parameter validation', async () => {
    vi.spyOn(apiClient, 'listScenarios').mockResolvedValue(mockScenarios);
    const mockValidation: ScenarioValidationResult = {
      scenarioId: 'added_latency',
      valid: true,
      engine: 'toxiproxy',
      engineHealthy: true,
      capabilitiesSupported: true,
      missingCapabilities: [],
      errors: [],
    };
    vi.spyOn(apiClient, 'validateScenario').mockResolvedValue(mockValidation);

    renderWithProviders(<ScenariosPage />);

    await waitFor(() => {
      expect(screen.getByText('Added Latency (Scenario B)')).toBeInTheDocument();
    });

    // Click Configure on the Added Latency card
    const configureButtons = screen.getAllByRole('button', { name: /Configure/i });
    fireEvent.click(configureButtons[1]!); // Second card is added_latency

    await waitFor(() => {
      expect(screen.getByText(/Configure Scenario: Added Latency/i)).toBeInTheDocument();
    });

    // Click Validate Parameters
    const validateBtn = screen.getByRole('button', { name: /Validate Parameters/i });
    fireEvent.click(validateBtn);

    await waitFor(() => {
      expect(screen.getByText(/Snapshot Valid/i)).toBeInTheDocument();
      expect(screen.getByText(/supports all required capabilities/i)).toBeInTheDocument();
    });
  });

  it('allows quick run default triggering execution API', async () => {
    vi.spyOn(apiClient, 'listScenarios').mockResolvedValue(mockScenarios);
    const executeSpy = vi.spyOn(apiClient, 'executeScenario').mockResolvedValue({
      id: 'run_test_123',
      status: 'pending',
      target: { path: '/api/demo' },
      faults: [],
      profileId: null,
      createdAt: new Date().toISOString(),
    } as any);

    renderWithProviders(<ScenariosPage />);

    await waitFor(() => {
      expect(screen.getByText('Clean Baseline (Scenario A)')).toBeInTheDocument();
    });

    const runButtons = screen.getAllByRole('button', { name: /^Run$/i });
    fireEvent.click(runButtons[0]!); // First card

    await waitFor(() => {
      expect(executeSpy).toHaveBeenCalledWith('clean_baseline', undefined);
    });
  });

  it('allows cloning a built-in scenario into a user profile', async () => {
    vi.spyOn(apiClient, 'listScenarios').mockResolvedValue(mockScenarios);
    const saveProfileSpy = vi.spyOn(apiClient, 'saveScenarioAsProfile').mockResolvedValue({
      id: 'prof_cloned_456',
      name: 'Clean Baseline (Custom)',
      description: 'Cloned test profile',
      engine: 'toxiproxy',
      faults: [],
      target: { path: '/api/demo' },
    } as any);

    renderWithProviders(<ScenariosPage />);

    await waitFor(() => {
      expect(screen.getByText('Clean Baseline (Scenario A)')).toBeInTheDocument();
    });

    const cloneButtons = screen.getAllByRole('button', { name: /Clone/i });
    fireEvent.click(cloneButtons[0]!);

    await waitFor(() => {
      expect(screen.getByText(/Clone to User Profile/i)).toBeInTheDocument();
    });

    const saveBtn = screen.getByRole('button', { name: /Save Profile/i });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(saveProfileSpy).toHaveBeenCalledWith(
        'clean_baseline',
        expect.objectContaining({
          name: 'Clean Baseline (Scenario A) (Custom)',
        })
      );
    });
  });
});
