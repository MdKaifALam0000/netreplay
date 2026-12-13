import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  PlayCircle,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import { useProfiles, useCreateProfile, useStartRun, useEngines } from '../api/hooks';
import type { CreateProfileInput, Fault, FaultType } from '../types/api';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { useToast } from '../components/ui/Toast';

export const ExperimentCreatePage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const prefillProfileId = searchParams.get('profileId') || '';

  const { data: profilesData } = useProfiles();
  const profiles = profilesData?.items || [];

  const { data: enginesData } = useEngines();
  const engines = enginesData?.engines || [];

  const [mode, setMode] = useState<'profile' | 'custom'>(prefillProfileId ? 'profile' : 'custom');
  const [selectedProfileId, setSelectedProfileId] = useState(prefillProfileId);

  // Engine selection
  const [selectedEngineId, setSelectedEngineId] = useState('toxiproxy');
  const selectedEngine = engines.find((e) => e.id === selectedEngineId) || engines[0];

  // Custom experiment form state
  const [name, setName] = useState('Dynamic Network Fault Run');
  const [description, setDescription] = useState('Experiment triggered from web dashboard');
  const [requestCount, setRequestCount] = useState(10);
  const [requestTimeoutMs, setRequestTimeoutMs] = useState(5000);

  // Target selection (strictly restricted to configured target)
  const [targetEndpoint, setTargetEndpoint] = useState('/api/demo');

  // Fault selection
  const [faultType, setFaultType] = useState<FaultType>('latency');
  const [stream, setStream] = useState<'downstream' | 'upstream'>('downstream');
  const [latencyMs, setLatencyMs] = useState(250);
  const [jitterMs, setJitterMs] = useState(20);
  const [timeoutMs, setTimeoutMs] = useState(2000);
  const [rateKbps, setRateKbps] = useState(250);
  const [lossPercentage, setLossPercentage] = useState(10);

  const createProfile = useCreateProfile();
  const startRun = useStartRun();
  const { toast } = useToast();
  const navigate = useNavigate();

  const isSubmitting = createProfile.isPending || startRun.isPending;

  // Auto-switch fault type if not supported by selected engine
  useEffect(() => {
    if (selectedEngine?.capabilities?.supportedFaultTypes) {
      const supported = selectedEngine.capabilities.supportedFaultTypes;
      if (!supported.includes(faultType)) {
        setFaultType((supported[0] as FaultType) || 'latency');
      }
    }
  }, [selectedEngineId, selectedEngine]);

  const buildFault = (): Fault => {
    if (faultType === 'latency') {
      return {
        type: 'latency',
        latencyMs: Number(latencyMs),
        jitterMs: Number(jitterMs) || 0,
        stream,
        toxicity: 1.0,
      };
    }
    if (faultType === 'timeout') {
      return {
        type: 'timeout',
        timeoutMs: Number(timeoutMs),
        stream,
        toxicity: 1.0,
      };
    }
    if (faultType === 'bandwidth') {
      return {
        type: 'bandwidth',
        rateKbps: Number(rateKbps),
        stream,
        toxicity: 1.0,
      };
    }
    if (faultType === 'packet_loss') {
      return {
        type: 'packet_loss',
        lossPercentage: Number(lossPercentage),
        stream,
        toxicity: 1.0,
      };
    }
    return {
      type: 'reset',
      stream,
      toxicity: 1.0,
    };
  };

  const handleLaunch = async (e: React.FormEvent) => {
    e.preventDefault();

    try {
      let targetProfileId = selectedProfileId;

      if (mode === 'custom') {
        if (!name.trim()) {
          toast({ title: 'Validation Error', message: 'Experiment name is required.', type: 'error' });
          return;
        }

        if (selectedEngine && !selectedEngine.healthy) {
          toast({
            title: 'Engine Unavailable',
            message: `Selected engine "${selectedEngine.name}" is not operational: ${selectedEngine.healthMessage || 'Unavailable in current runtime.'}`,
            type: 'error',
          });
          return;
        }

        const fault = buildFault();
        const profilePayload: CreateProfileInput = {
          name: name.trim(),
          description: description.trim() || undefined,
          engine: selectedEngineId,
          target: {
            type: 'http',
            path: targetEndpoint,
            method: 'GET',
          },
          requestCount: Number(requestCount),
          requestTimeoutMs: Number(requestTimeoutMs),
          faults: [fault],
          tags: ['dashboard', selectedEngineId, faultType],
        };

        const created = await createProfile.mutateAsync(profilePayload);
        targetProfileId = created.id;
      }

      if (!targetProfileId) {
        toast({ title: 'Profile Required', message: 'Please select a profile to run.', type: 'error' });
        return;
      }

      const run = await startRun.mutateAsync(targetProfileId);
      toast({
        title: 'Experiment Started',
        message: `Run ${run.id.slice(0, 8)}... accepted by runner`,
        type: 'success',
      });
      navigate(`/runs/${run.id}`);
    } catch (err: any) {
      toast({
        title: 'Launch Failed',
        message: err.message || 'An error occurred while launching experiment',
        type: 'error',
      });
    }
  };

  const selectedProfileObj = profiles.find((p) => p.id === selectedProfileId);

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h2 className="text-xl font-bold text-zinc-100 flex items-center gap-2">
          <PlayCircle className="w-5 h-5 text-indigo-400" />
          Create and Launch Experiment
        </h2>
        <p className="text-xs text-zinc-400 mt-1">
          Specify network conditions, inspect pre-run preview, and trigger bounded execution.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Form Inputs (2 cols) */}
        <div className="lg:col-span-2">
          <form onSubmit={handleLaunch} className="space-y-6">
            {/* Mode Selector */}
            <div className="p-1.5 bg-surface-raised border border-surface-border rounded-xl flex items-center gap-1">
              <button
                type="button"
                onClick={() => setMode('custom')}
                className={`flex-1 py-2 text-xs font-medium rounded-lg transition-colors ${
                  mode === 'custom'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Compose New Fault
              </button>
              <button
                type="button"
                onClick={() => setMode('profile')}
                className={`flex-1 py-2 text-xs font-medium rounded-lg transition-colors ${
                  mode === 'profile'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Use Saved Profile
              </button>
            </div>

            {mode === 'profile' ? (
              <Card title="Select Profile" description="Pick an existing profile to run">
                <Select
                  label="Saved Profile"
                  value={selectedProfileId}
                  onChange={(e) => setSelectedProfileId(e.target.value)}
                  required
                >
                  <option value="">-- Choose a profile --</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.requestCount} reqs, {p.faults.map((f) => f.type).join(', ')})
                    </option>
                  ))}
                </Select>
              </Card>
            ) : (
              <div className="space-y-4">
                <Card title="Experiment Specifications" description="Name, target, and backend engine">
                  <div className="space-y-4">
                    <Input
                      label="Experiment Name"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Edge Latency Spike Under High Load"
                    />

                    <Input
                      label="Description"
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                    />

                    {/* Engine Backend Selection */}
                    <div>
                      <label className="text-xs font-medium text-zinc-300 block mb-1.5">
                        Pluggable Fault Engine Backend
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {engines.map((eng) => (
                          <div
                            key={eng.id}
                            onClick={() => setSelectedEngineId(eng.id)}
                            className={`p-3 rounded-lg border cursor-pointer transition-all ${
                              selectedEngineId === eng.id
                                ? 'border-indigo-500 bg-indigo-950/30 shadow-sm'
                                : 'border-surface-border bg-surface hover:border-zinc-700'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-semibold text-zinc-100">{eng.name}</span>
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium border ${
                                  eng.healthy
                                    ? 'bg-emerald-950/60 text-emerald-400 border-emerald-800/60'
                                    : 'bg-amber-950/60 text-amber-400 border-amber-800/60'
                                }`}
                              >
                                {eng.healthy ? 'Available' : 'Unavailable'}
                              </span>
                            </div>
                            <p className="text-[11px] text-zinc-400 mt-1 line-clamp-2">{eng.description}</p>
                            {eng.capabilities && (
                              <div className="mt-2 flex flex-wrap gap-1">
                                {eng.capabilities.supportedFaultTypes.map((ft) => (
                                  <span
                                    key={ft}
                                    className="text-[9px] font-mono px-1 py-0.2 rounded bg-zinc-800 text-zinc-300"
                                  >
                                    {ft}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>

                      {selectedEngine && !selectedEngine.healthy && (
                        <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-800/50 text-amber-300 text-xs flex items-start gap-2 mt-2">
                          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                          <div>
                            <span className="font-semibold block">Engine Offline / Unavailable:</span>
                            <span>{selectedEngine.healthMessage || 'This backend is unavailable in current runtime.'}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <Input
                        label="Request Probes (1 - 100)"
                        type="number"
                        min={1}
                        max={100}
                        value={requestCount}
                        onChange={(e) => setRequestCount(Number(e.target.value))}
                      />
                      <Input
                        label="Request Timeout (ms)"
                        type="number"
                        min={100}
                        max={30000}
                        value={requestTimeoutMs}
                        onChange={(e) => setRequestTimeoutMs(Number(e.target.value))}
                      />
                    </div>

                    {/* Restricted Target Selection */}
                    <div>
                      <Select
                        label="Test Target Endpoint"
                        value={targetEndpoint}
                        onChange={(e) => setTargetEndpoint(e.target.value)}
                        helperText="Restricted strictly to the local Node.js test-target via Toxiproxy listener (127.0.0.1:8666)"
                      >
                        <option value="/api/demo">GET /api/demo (Default JSON probe)</option>
                        <option value="/api/slow">GET /api/slow (Simulated processing delay)</option>
                        <option value="/health">GET /health (Target health check)</option>
                      </Select>
                    </div>
                  </div>
                </Card>

                {/* Fault Details Card */}
                <Card title="Network Fault Parameters" description="Define the exact failure to inject">
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <Select
                        label="Fault Type"
                        value={faultType}
                        onChange={(e) => setFaultType(e.target.value as any)}
                      >
                        {(selectedEngine?.capabilities?.supportedFaultTypes || ['latency', 'timeout', 'bandwidth', 'reset']).map((ft) => {
                          if (ft === 'latency') return <option key={ft} value="latency">Latency (Packet delay)</option>;
                          if (ft === 'timeout') return <option key={ft} value="timeout">Timeout (Connection stall)</option>;
                          if (ft === 'bandwidth') return <option key={ft} value="bandwidth">Bandwidth (Rate limit)</option>;
                          if (ft === 'reset') return <option key={ft} value="reset">TCP Reset (Immediate RST)</option>;
                          if (ft === 'packet_loss') return <option key={ft} value="packet_loss">Packet Loss (Netem loss rate)</option>;
                          return <option key={ft} value={ft}>{ft}</option>;
                        })}
                      </Select>

                      <Select
                        label="Traffic Stream"
                        value={stream}
                        onChange={(e) => setStream(e.target.value as any)}
                        helperText="Direction to apply the fault"
                      >
                        <option value="downstream">Downstream (Target → Client)</option>
                        <option value="upstream">Upstream (Client → Target)</option>
                      </Select>
                    </div>

                    {faultType === 'latency' && (
                      <div className="grid grid-cols-2 gap-4 animate-in fade-in">
                        <Input
                          label="Added Delay (ms)"
                          type="number"
                          min={selectedEngine?.capabilities?.parameterLimits?.minLatencyMs ?? 0}
                          max={selectedEngine?.capabilities?.parameterLimits?.maxLatencyMs ?? 60000}
                          value={latencyMs}
                          onChange={(e) => setLatencyMs(Number(e.target.value))}
                          helperText="Exact delay injected into TCP stream"
                        />
                        <Input
                          label="Jitter (± ms)"
                          type="number"
                          min={selectedEngine?.capabilities?.parameterLimits?.minJitterMs ?? 0}
                          max={selectedEngine?.capabilities?.parameterLimits?.maxJitterMs ?? 30000}
                          value={jitterMs}
                          onChange={(e) => setJitterMs(Number(e.target.value))}
                          helperText="Randomized delay variance"
                        />
                      </div>
                    )}

                    {faultType === 'timeout' && (
                      <div className="animate-in fade-in">
                        <Input
                          label="Timeout Delay (ms)"
                          type="number"
                          min={selectedEngine?.capabilities?.parameterLimits?.minTimeoutMs ?? 0}
                          max={selectedEngine?.capabilities?.parameterLimits?.maxTimeoutMs ?? 60000}
                          value={timeoutMs}
                          onChange={(e) => setTimeoutMs(Number(e.target.value))}
                          helperText="0 stalls indefinitely until removed"
                        />
                      </div>
                    )}

                    {faultType === 'bandwidth' && (
                      <div className="animate-in fade-in">
                        <Input
                          label="Rate Limit (KB/s)"
                          type="number"
                          min={selectedEngine?.capabilities?.parameterLimits?.minBandwidthKbps ?? 1}
                          max={selectedEngine?.capabilities?.parameterLimits?.maxBandwidthKbps ?? 1000000}
                          value={rateKbps}
                          onChange={(e) => setRateKbps(Number(e.target.value))}
                          helperText="Throttles connection bandwidth"
                        />
                      </div>
                    )}

                    {faultType === 'packet_loss' && (
                      <div className="animate-in fade-in">
                        <Input
                          label="Packet Loss Percentage (%)"
                          type="number"
                          min={0.01}
                          max={selectedEngine?.capabilities?.parameterLimits?.maxPacketLossPercentage ?? 100}
                          value={lossPercentage}
                          onChange={(e) => setLossPercentage(Number(e.target.value))}
                          helperText="Percentage of packets dropped"
                        />
                      </div>
                    )}
                  </div>
                </Card>
              </div>
            )}

            <Button
              type="submit"
              size="lg"
              className="w-full"
              isLoading={isSubmitting}
              disabled={mode === 'custom' && Boolean(selectedEngine && !selectedEngine.healthy)}
              icon={<PlayCircle className="w-5 h-5" />}
            >
              Start Experiment Run
            </Button>
          </form>
        </div>

        {/* Pre-Run Summary Card (1 col) */}
        <div className="space-y-4">
          <Card
            title="Pre-Run Summary"
            description="Verified configuration before execution"
            className="border-indigo-500/30 bg-surface-raised/90 sticky top-24"
          >
            <div className="space-y-3 text-xs">
              <div className="flex items-center gap-2 text-emerald-400 font-medium">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>Target Whitelist Validated</span>
              </div>

              <div className="p-3 bg-surface rounded-lg border border-surface-border space-y-2">
                <div className="flex justify-between">
                  <span className="text-zinc-400">Fault Engine:</span>
                  <span className="font-mono text-zinc-200">
                    {mode === 'custom' ? (selectedEngine?.name || selectedEngineId) : (selectedProfileObj?.engine || 'toxiproxy')}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Target URL:</span>
                  <span className="font-mono text-zinc-200">
                    http://127.0.0.1:8666{mode === 'custom' ? targetEndpoint : selectedProfileObj?.target.path || '/api/demo'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Probes:</span>
                  <span className="font-mono text-zinc-200">
                    {mode === 'custom' ? requestCount : selectedProfileObj?.requestCount || '—'} requests
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-zinc-400">Timeout:</span>
                  <span className="font-mono text-zinc-200">
                    {mode === 'custom' ? requestTimeoutMs : selectedProfileObj?.requestTimeoutMs || '—'} ms
                  </span>
                </div>
              </div>

              <div className="p-3 bg-surface rounded-lg border border-surface-border space-y-1.5">
                <span className="text-zinc-400 font-semibold block">Fault Blueprint:</span>
                {mode === 'custom' ? (
                  <p className="font-mono text-indigo-300 font-medium">
                    {faultType === 'latency' && `+${latencyMs}ms delay (jitter ±${jitterMs}ms, ${stream})`}
                    {faultType === 'timeout' && `TCP stall ${timeoutMs}ms (${stream})`}
                    {faultType === 'bandwidth' && `Throttled to ${rateKbps} KB/s (${stream})`}
                    {faultType === 'packet_loss' && `Drop ${lossPercentage}% packets (${stream})`}
                    {faultType === 'reset' && `Immediate TCP RST segment (${stream})`}
                  </p>
                ) : (
                  <p className="font-mono text-indigo-300 font-medium">
                    {selectedProfileObj
                      ? selectedProfileObj.faults.map((f) => f.type).join(', ')
                      : 'None selected'}
                  </p>
                )}
              </div>

              <div className="p-3 bg-indigo-950/30 border border-indigo-800/40 rounded-lg text-indigo-200 text-[11px] leading-relaxed">
                <strong>Execution Guarantee:</strong> Injected faults are removed automatically in a <code>finally</code> block immediately upon completion or cancellation. No lingering toxics persist.
              </div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
