import type { GlobalOptions } from './types.js';

export class CliApiError extends Error {
  public statusCode: number;
  public error: string;
  public details?: unknown;

  constructor(message: string, statusCode: number, error = 'API_ERROR', details?: unknown) {
    super(message);
    this.name = 'CliApiError';
    this.statusCode = statusCode;
    this.error = error;
    this.details = details;
  }
}

export class CliConnectionError extends Error {
  public url: string;
  constructor(message: string, url: string) {
    super(message);
    this.name = 'CliConnectionError';
    this.url = url;
  }
}

export class CliTimeoutError extends Error {
  public timeoutMs: number;
  constructor(message: string, timeoutMs: number) {
    super(message);
    this.name = 'CliTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

export class CliApiClient {
  private baseUrl: string;
  private timeoutMs: number;

  constructor(options: GlobalOptions) {
    this.baseUrl = options.apiUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  private async request<T>(
    path: string,
    options: RequestInit = {}
  ): Promise<T> {
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal
      ? AbortSignal.any([options.signal, timeoutSignal])
      : timeoutSignal;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'NetReplay-CLI/1.0',
      ...(options.headers as Record<string, string>),
    };

    if (options.body && typeof options.body === 'string' && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }

    try {
      const response = await fetch(url, {
        ...options,
        headers,
        signal,
      });

      if (response.status === 204) {
        return undefined as unknown as T;
      }

      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');

      if (!response.ok) {
        let errMessage = `HTTP ${response.status} ${response.statusText}`;
        let errCode = 'API_ERROR';
        let errDetails: unknown = undefined;

        if (isJson) {
          try {
            const errorPayload: any = await response.json();
            errMessage = errorPayload.message || errorPayload.error || errMessage;
            errCode = errorPayload.error || errCode;
            errDetails = errorPayload.details || errorPayload.issues;
          } catch {
            // fallback
          }
        } else {
          try {
            const rawText = await response.text();
            if (rawText.trim().length > 0) errMessage = rawText;
          } catch {
            // fallback
          }
        }

        throw new CliApiError(errMessage, response.status, errCode, errDetails);
      }

      if (isJson) {
        return (await response.json()) as T;
      }

      return (await response.text()) as unknown as T;
    } catch (err: any) {
      if (err instanceof CliApiError) {
        throw err;
      }
      if (err.name === 'TimeoutError' || err.name === 'AbortError') {
        throw new CliTimeoutError(
          `Request to ${url} timed out after ${this.timeoutMs}ms`,
          this.timeoutMs
        );
      }
      if (err.cause?.code === 'ECONNREFUSED' || err.message?.includes('fetch failed')) {
        throw new CliConnectionError(
          `Unable to reach NetReplay API at ${this.baseUrl}. Is the backend running? (Start via: npm run dev:api)`,
          this.baseUrl
        );
      }
      throw err;
    }
  }

  // --- Health Endpoints ---
  async incidents(suffix:string,body?:object):Promise<any>{
    const url=new URL(this.baseUrl)
    if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.username||url.password||url.search||url.hash||url.pathname!=='/'||!['http:','https:'].includes(url.protocol))throw Error('Use --api-url http://127.0.0.1:13100')
    return this.request('/api/v1/checkout/incidents'+suffix,{redirect:'error',...(body?{method:'POST',body:JSON.stringify(body)}:{})})
  }

  async discovery(suffix:string,body?:object):Promise<any>{
    const url = new URL(this.baseUrl);
    if (!['127.0.0.1','localhost','[::1]'].includes(url.hostname) || url.username || url.password) {
      throw new Error('Discovery requires the loopback checkout API. Use --api-url http://127.0.0.1:13100');
    }
    return this.request('/api/v1/checkout/discovery/sessions'+suffix,body?{method:'POST',body:JSON.stringify(body)}:{});
  }

  async checkout(id?: string, body?: object): Promise<any> {
    return this.request('/api/v1/checkout' + (id ? '/' + encodeURIComponent(id) : ''),
      body ? {method:'POST', body:JSON.stringify(body)} : {});
  }

  async getHealth(): Promise<{ status: string; database?: string; engine?: string; uptimeSeconds?: number }> {
    try {
      return await this.request('/api/v1/health');
    } catch {
      return await this.request('/health');
    }
  }

  async getV1Health(): Promise<any> {
    return this.request('/api/v1/health');
  }

  // --- Engine Endpoints ---
  async getEngines(): Promise<{ engines: any[] }> {
    return this.request('/api/v1/engines');
  }

  async getEngineStatus(id: string): Promise<any> {
    return this.request(`/api/v1/engines/${encodeURIComponent(id)}`);
  }

  // --- Profile Endpoints ---
  async listProfiles(): Promise<any[]> {
    return this.request('/api/v1/profiles');
  }

  async getProfile(id: string): Promise<any> {
    return this.request(`/api/v1/profiles/${encodeURIComponent(id)}`);
  }

  async createProfile(data: any): Promise<any> {
    return this.request('/api/v1/profiles', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async deleteProfile(id: string): Promise<any> {
    return this.request(`/api/v1/profiles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  // --- Experiment Run Endpoints ---
  async createRun(data: any): Promise<any> {
    return this.request('/api/v1/runs', {
      method: 'POST',
      body: JSON.stringify(data),
    });
  }

  async listRuns(limit = 20, page = 1): Promise<{ items: any[]; total: number; page: number; totalPages: number }> {
    return this.request(`/api/v1/runs?limit=${limit}&page=${page}`);
  }

  async getRun(id: string): Promise<any> {
    return this.request(`/api/v1/runs/${encodeURIComponent(id)}`);
  }

  async replayRun(id: string): Promise<any> {
    return this.request(`/api/v1/runs/${encodeURIComponent(id)}/replay`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async cancelRun(id: string): Promise<any> {
    return this.request(`/api/v1/runs/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  }

  async getReport(id: string, format: 'json' | 'markdown' = 'json'): Promise<any> {
    return this.request(`/api/v1/runs/${encodeURIComponent(id)}/report?format=${format}`);
  }

  // --- Failure Diagnosis Endpoints ---
  async diagnoseRun(id: string, options: { forceRegenerate?: boolean; baselineRunId?: string } = {}): Promise<any> {
    return this.request(`/api/v1/runs/${encodeURIComponent(id)}/diagnose`, {
      method: 'POST',
      body: JSON.stringify(options),
    });
  }

  async getDiagnosis(id: string): Promise<any> {
    return this.request(`/api/v1/runs/${encodeURIComponent(id)}/diagnosis`);
  }

  // --- Minimization Endpoints ---
  async startMinimization(runId: string, input: any): Promise<any> {
    return this.request(`/api/v1/runs/${encodeURIComponent(runId)}/minimize`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async getMinimization(id: string): Promise<any> {
    return this.request(`/api/v1/minimizations/${encodeURIComponent(id)}`);
  }

  // --- Benchmark Endpoints ---
  async listBenchmarks(): Promise<any[]> {
    return this.request('/api/v1/benchmarks/scenarios');
  }

  async runBenchmark(scenarioId: string, options: any = {}): Promise<any> {
    return this.request('/api/v1/benchmarks/runs', {
      method: 'POST',
      body: JSON.stringify({ scenarioId, ...options }),
    });
  }

  async getBenchmark(id: string): Promise<any> {
    return this.request(`/api/v1/benchmarks/runs/${encodeURIComponent(id)}`);
  }

  // --- Failure Scenario Endpoints (Step 12) ---
  async listScenarios(query?: { category?: string; tag?: string; engine?: string }): Promise<any> {
    const params = new URLSearchParams();
    if (query?.category) params.set('category', query.category);
    if (query?.tag) params.set('tag', query.tag);
    if (query?.engine) params.set('engine', query.engine);
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/api/v1/scenarios${qs}`);
  }

  async getScenario(id: string): Promise<any> {
    return this.request(`/api/v1/scenarios/${encodeURIComponent(id)}`);
  }

  async validateScenario(id: string, overrides?: Record<string, any>): Promise<any> {
    return this.request(`/api/v1/scenarios/${encodeURIComponent(id)}/validate`, {
      method: 'POST',
      body: JSON.stringify({ overrides }),
    });
  }

  async executeScenario(id: string, overrides?: Record<string, any>): Promise<any> {
    return this.request(`/api/v1/scenarios/${encodeURIComponent(id)}/runs`, {
      method: 'POST',
      body: JSON.stringify({ overrides }),
    });
  }

  async saveScenarioAsProfile(id: string, options: { name?: string; description?: string; overrides?: Record<string, any> } = {}): Promise<any> {
    return this.request(`/api/v1/scenarios/${encodeURIComponent(id)}/save-profile`, {
      method: 'POST',
      body: JSON.stringify(options),
    });
  }

  // --- Experiment Comparison Endpoints (Step 13) ---
  async createComparison(body: {
    referenceRunId: string;
    candidateRunId: string;
    mode?: string;
    thresholds?: Record<string, any>;
    bestEffort?: boolean;
  }): Promise<any> {
    return this.request('/api/v1/comparisons', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async getComparison(id: string): Promise<any> {
    return this.request(`/api/v1/comparisons/${encodeURIComponent(id)}`);
  }

  async listComparisons(query?: { runId?: string; mode?: string; classification?: string; limit?: number; page?: number }): Promise<any> {
    const params = new URLSearchParams();
    if (query?.runId) params.set('runId', query.runId);
    if (query?.mode) params.set('mode', query.mode);
    if (query?.classification) params.set('classification', query.classification);
    if (query?.limit) params.set('limit', String(query.limit));
    if (query?.page) params.set('page', String(query.page));
    const qs = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/api/v1/comparisons${qs}`);
  }

  async getComparisonReport(id: string, format: 'markdown' | 'json' = 'markdown'): Promise<string> {
    const url = `${this.baseUrl}/api/v1/comparisons/${encodeURIComponent(id)}/report?format=${format}`;
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    const res = await fetch(url, {
      signal: timeoutSignal,
      headers: {
        Accept: format === 'markdown' ? 'text/markdown' : 'application/json',
        'User-Agent': 'NetReplay-CLI/1.0',
      },
    });

    if (!res.ok) {
      throw new CliApiError(`Failed to fetch report: ${res.statusText}`, res.status);
    }
    return res.text();
  }
}
