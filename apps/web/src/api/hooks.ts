/**
 * NetReplay TanStack Query Hooks
 * Implements bounded polling: only polls while runs are active (non-terminal).
 * Automatically stops polling when all runs reach terminal states.
 */

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from './client';
import type {
  CreateProfileInput,
  UpdateProfileInput,
  RunStatus,
  StartMinimizationInput,
} from '../types/api';

export const isTerminalStatus = (status: RunStatus | string): boolean => {
  return ['completed', 'failed', 'cancelled'].includes(status);
};

// Health and Engines
export const useHealth = () =>
  useQuery({
    queryKey: ['health'],
    queryFn: () => apiClient.getHealth(),
    refetchInterval: 15000,
    staleTime: 10000,
  });

export const useV1Health = () =>
  useQuery({
    queryKey: ['v1-health'],
    queryFn: () => apiClient.getV1Health(),
    refetchInterval: 15000,
    staleTime: 10000,
  });

export const useEngines = () =>
  useQuery({
    queryKey: ['engines'],
    queryFn: () => apiClient.getEngines(),
    refetchInterval: 15000,
    staleTime: 10000,
  });

export const useToxiproxyEngine = () =>
  useQuery({
    queryKey: ['engine-toxiproxy'],
    queryFn: () => apiClient.getToxiproxyEngine(),
    refetchInterval: 10000,
    staleTime: 8000,
  });

// Profiles
export const useProfiles = (params?: { page?: number; limit?: number; tag?: string }) =>
  useQuery({
    queryKey: ['profiles', params],
    queryFn: () => apiClient.listProfiles(params),
    staleTime: 30000,
  });

export const useProfile = (id?: string) =>
  useQuery({
    queryKey: ['profile', id],
    queryFn: () => (id ? apiClient.getProfile(id) : null),
    enabled: Boolean(id),
  });

export const useCreateProfile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateProfileInput) => apiClient.createProfile(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['profiles'] });
    },
  });
};

export const useUpdateProfile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateProfileInput }) =>
      apiClient.updateProfile(id, data),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['profiles'] });
      queryClient.invalidateQueries({ queryKey: ['profile', variables.id] });
    },
  });
};

export const useDeleteProfile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.deleteProfile(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['profiles'] });
    },
  });
};

// Runs with Bounded Polling
export const useRuns = (params?: { page?: number; limit?: number; status?: string; profileId?: string }) =>
  useQuery({
    queryKey: ['runs', params],
    queryFn: () => apiClient.listRuns(params),
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data?.items || data.items.length === 0) return false;
      const hasActiveRuns = data.items.some((r) => !isTerminalStatus(r.status));
      // Bounded polling: poll every 1.5s only while active runs exist; stop when all are terminal
      return hasActiveRuns ? 1500 : false;
    },
  });

export const useRun = (id?: string) =>
  useQuery({
    queryKey: ['run', id],
    queryFn: () => (id ? apiClient.getRun(id) : null),
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const run = query.state.data;
      if (!run) return false;
      // Stop polling as soon as terminal status is reached
      return !isTerminalStatus(run.status) ? 1000 : false;
    },
  });

// Keep final reads separate from in-flight polling. A late live response
// must never replace measurements fetched after the terminal status.
export const useRunEvents = (id?: string, isRunActive = false) =>
  useQuery({
    queryKey: ['run-events', id, isRunActive ? 'live' : 'final'],
    queryFn: async () => {
      if (!id) return [];
      const events = await apiClient.getRunEvents(id);
      // The runner commits the terminal status just before its last audit event.
      // Allow one follow-up read without leaving a permanent poll on old runs.
      if (!isRunActive && !events.some(e =>
        e.eventType === 'state_change' && isTerminalStatus(e.details?.to)
      )) {
        await new Promise(resolve => setTimeout(resolve, 250));
        return apiClient.getRunEvents(id);
      }
      return events;
    },
    enabled: Boolean(id),
    refetchInterval: isRunActive ? 1500 : false,
  });

export const useRunRequests = (id?: string, isRunActive = false) =>
  useQuery({
    queryKey: ['run-requests', id, isRunActive ? 'live' : 'final'],
    queryFn: () => (id ? apiClient.getRunRequests(id) : []),
    enabled: Boolean(id),
    refetchInterval: isRunActive ? 1500 : false,
  });

export const useStartRun = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (profileId: string) => apiClient.startRun(profileId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['runs'] });
    },
  });
};

export const useReplayRun = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.replayRun(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['runs'] });
    },
  });
};

export const useCancelRun = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.cancelRun(id),
    onSuccess: (_, runId) => {
      queryClient.invalidateQueries({ queryKey: ['runs'] });
      queryClient.invalidateQueries({ queryKey: ['run', runId] });
      queryClient.invalidateQueries({ queryKey: ['run-events', runId] });
    },
  });
};

// ============================================================================
// Automatic Failure Minimization Hooks
// ============================================================================

export const isTerminalMinimizationStatus = (status?: string): boolean =>
  status === 'completed' ||
  status === 'failed' ||
  status === 'cancelled' ||
  status === 'budget_exhausted' ||
  status === 'baseline_not_reproducible';

export const useMinimization = (id?: string) =>
  useQuery({
    queryKey: ['minimization', id],
    queryFn: () => (id ? apiClient.getMinimization(id) : null),
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const min = query.state.data;
      if (!min) return false;
      return !isTerminalMinimizationStatus(min.status) ? 1000 : false;
    },
  });

export const useMinimizationAttempts = (id?: string, isMinimizationActive = false) =>
  useQuery({
    queryKey: ['minimization-attempts', id],
    queryFn: () => (id ? apiClient.getMinimizationAttempts(id) : { items: [], total: 0 }),
    enabled: Boolean(id),
    refetchInterval: isMinimizationActive ? 1000 : false,
  });

export const useStartMinimization = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ runId, input }: { runId: string; input: StartMinimizationInput }) =>
      apiClient.startMinimization(runId, input),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['minimization', data.id] });
    },
  });
};

export const useCancelMinimization = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiClient.cancelMinimization(id),
    onSuccess: (_, id) => {
      queryClient.invalidateQueries({ queryKey: ['minimization', id] });
      queryClient.invalidateQueries({ queryKey: ['minimization-attempts', id] });
    },
  });
};

// ----------------------------------------------------------------------------
// Diagnosis Hooks
// ----------------------------------------------------------------------------
export const useRunDiagnosis = (runId?: string) =>
  useQuery({
    queryKey: ['diagnosis', runId],
    queryFn: () => (runId ? apiClient.getRunDiagnosis(runId) : null),
    enabled: Boolean(runId),
    retry: false,
  });

export const useDiagnoseRun = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      runId,
      options,
    }: {
      runId: string;
      options?: { forceRegenerate?: boolean; baselineRunId?: string };
    }) => apiClient.diagnoseRun(runId, options),
    onSuccess: (data, variables) => {
      queryClient.setQueryData(['diagnosis', variables.runId], data);
      queryClient.invalidateQueries({ queryKey: ['run', variables.runId] });
    },
  });
};

// ----------------------------------------------------------------------------
// Scenario Hooks (Step 12)
// ----------------------------------------------------------------------------
export const useScenarios = (query: import('../types/api').ListScenariosQuery = {}) =>
  useQuery({
    queryKey: ['scenarios', query],
    queryFn: () => apiClient.listScenarios(query),
    staleTime: 60000,
  });

export const useScenario = (id?: string) =>
  useQuery({
    queryKey: ['scenario', id],
    queryFn: () => (id ? apiClient.getScenario(id) : null),
    enabled: Boolean(id),
    staleTime: 60000,
  });

export const useValidateScenario = () =>
  useMutation({
    mutationFn: ({ id, overrides }: { id: string; overrides?: import('../types/api').ScenarioOverrides }) =>
      apiClient.validateScenario(id, overrides),
  });

export const useExecuteScenario = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, overrides }: { id: string; overrides?: import('../types/api').ScenarioOverrides }) =>
      apiClient.executeScenario(id, overrides),
    onSuccess: (run) => {
      queryClient.invalidateQueries({ queryKey: ['runs'] });
      queryClient.setQueryData(['run', run.id], run);
    },
  });
};

export const useSaveScenarioProfile = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body?: { name?: string; description?: string; overrides?: import('../types/api').ScenarioOverrides };
    }) => apiClient.saveScenarioAsProfile(id, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['profiles'] });
    },
  });
};

// ----------------------------------------------------------------------------
// Comparison Hooks (Step 13)
// ----------------------------------------------------------------------------
export const useComparisons = (query: import('../types/api').ListComparisonsQuery = {}) =>
  useQuery({
    queryKey: ['comparisons', query],
    queryFn: () => apiClient.listComparisons(query),
    staleTime: 30000,
  });

export const useComparison = (id?: string) =>
  useQuery({
    queryKey: ['comparison', id],
    queryFn: () => (id ? apiClient.getComparison(id) : null),
    enabled: Boolean(id),
  });

export const useRunComparisons = (runId?: string) =>
  useQuery({
    queryKey: ['run-comparisons', runId],
    queryFn: () => (runId ? apiClient.getRunComparisons(runId) : { comparisons: [] }),
    enabled: Boolean(runId),
  });

export const useCreateComparison = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: import('../types/api').CreateComparisonBody) => apiClient.createComparison(body),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['comparisons'] });
      queryClient.setQueryData(['comparison', data.id], data);
    },
  });
};
