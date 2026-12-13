import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import {
  BookOpen,
  Search,
  Play,
  Sliders,
  CheckCircle2,
  AlertCircle,
  ShieldCheck,
  Tag,
  Copy,
  Layers,
  Sparkles,
} from 'lucide-react';
import {
  useScenarios,
  useValidateScenario,
  useExecuteScenario,
  useSaveScenarioProfile,
} from '../api/hooks';
import type {
  ScenarioResponse,
  ScenarioCategory,
  ScenarioOverrides,
  ScenarioValidationResult,
} from '../types/api';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { Dialog } from '../components/ui/Dialog';
import { Input } from '../components/ui/Input';
import { Skeleton } from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';

const CATEGORIES: { label: string; value: ScenarioCategory | 'all' }[] = [
  { label: 'All Scenarios', value: 'all' },
  { label: 'Latency', value: 'latency' },
  { label: 'Jitter', value: 'jitter' },
  { label: 'Bandwidth', value: 'bandwidth' },
  { label: 'Timeout', value: 'timeout' },
  { label: 'Connection Reset', value: 'reset' },
  { label: 'Compound Failures', value: 'compound' },
  { label: 'Minimization', value: 'minimization' },
];

export const ScenariosPage: React.FC = () => {
  const [selectedCategory, setSelectedCategory] = useState<ScenarioCategory | 'all'>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedTag, setSelectedTag] = useState<string>('');

  // Selected scenario for configuration / run modal
  const [configScenario, setConfigScenario] = useState<ScenarioResponse | null>(null);
  // Selected scenario for Save as Profile modal
  const [saveProfileScenario, setSaveProfileScenario] = useState<ScenarioResponse | null>(null);

  // Form overrides state
  const [overrideLatencyMs, setOverrideLatencyMs] = useState<number | undefined>(undefined);
  const [overrideJitterMs, setOverrideJitterMs] = useState<number | undefined>(undefined);
  const [overrideRateKbps, setOverrideRateKbps] = useState<number | undefined>(undefined);
  const [overrideRequestCount, setOverrideRequestCount] = useState<number | undefined>(undefined);
  const [overrideTimeoutMs, setOverrideTimeoutMs] = useState<number | undefined>(undefined);
  const [overrideTargetPath, setOverrideTargetPath] = useState<string>('');

  // Profile Save Form state
  const [profileName, setProfileName] = useState('');
  const [profileDescription, setProfileDescription] = useState('');

  // Validation state
  const [validationResult, setValidationResult] = useState<ScenarioValidationResult | null>(null);
  const [isValidating, setIsValidating] = useState(false);

  const { data: scenarios, isLoading, error, refetch } = useScenarios({
    category: selectedCategory === 'all' ? undefined : selectedCategory,
    tag: selectedTag || undefined,
  });

  const validateMutation = useValidateScenario();
  const executeMutation = useExecuteScenario();
  const saveProfileMutation = useSaveScenarioProfile();

  const { toast } = useToast();
  const navigate = useNavigate();

  const scenarioList: ScenarioResponse[] = Array.isArray(scenarios)
    ? scenarios
    : ((scenarios as any)?.scenarios || []);

  const filteredScenarios = scenarioList.filter((sc) => {
    if (!searchTerm) return true;
    const term = searchTerm.toLowerCase();
    return (
      sc.name.toLowerCase().includes(term) ||
      sc.description.toLowerCase().includes(term) ||
      sc.id.toLowerCase().includes(term) ||
      sc.tags.some((t) => t.toLowerCase().includes(term))
    );
  });

  const openConfigModal = (scenario: ScenarioResponse) => {
    setConfigScenario(scenario);
    setValidationResult(null);
    setOverrideLatencyMs(
      scenario.editableParameters.latencyMs ? Number(scenario.editableParameters.latencyMs.default) : undefined
    );
    setOverrideJitterMs(
      scenario.editableParameters.jitterMs ? Number(scenario.editableParameters.jitterMs.default) : undefined
    );
    setOverrideRateKbps(
      scenario.editableParameters.rateKbps ? Number(scenario.editableParameters.rateKbps.default) : undefined
    );
    setOverrideRequestCount(scenario.requestCount);
    setOverrideTimeoutMs(scenario.requestTimeoutMs);
    setOverrideTargetPath(scenario.target.path);
  };

  const openSaveProfileModal = (scenario: ScenarioResponse) => {
    setSaveProfileScenario(scenario);
    setProfileName(`${scenario.name} (Custom)`);
    setProfileDescription(`Customized configuration cloned from built-in scenario: ${scenario.id}`);
  };

  const buildCurrentOverrides = (): ScenarioOverrides => {
    const overrides: ScenarioOverrides = {};
    if (overrideLatencyMs !== undefined) overrides.latencyMs = Number(overrideLatencyMs);
    if (overrideJitterMs !== undefined) overrides.jitterMs = Number(overrideJitterMs);
    if (overrideRateKbps !== undefined) overrides.rateKbps = Number(overrideRateKbps);
    if (overrideRequestCount !== undefined) overrides.requestCount = Number(overrideRequestCount);
    if (overrideTimeoutMs !== undefined) overrides.requestTimeoutMs = Number(overrideTimeoutMs);
    if (overrideTargetPath) overrides.targetPath = overrideTargetPath;
    return overrides;
  };

  const handleValidate = async () => {
    if (!configScenario) return;
    setIsValidating(true);
    try {
      const overrides = buildCurrentOverrides();
      const res = await validateMutation.mutateAsync({
        id: configScenario.id,
        overrides: Object.keys(overrides).length > 0 ? overrides : undefined,
      });
      setValidationResult(res);
      if (res.valid) {
        toast({
          title: 'Configuration Valid',
          message: 'Parameter bounds and engine capabilities verified.',
          type: 'success',
        });
      } else {
        toast({
          title: 'Validation Failed',
          message: res.errors.join('; '),
          type: 'error',
        });
      }
    } catch (err: any) {
      toast({
        title: 'Validation Error',
        message: err.message || 'Failed to validate scenario overrides',
        type: 'error',
      });
    } finally {
      setIsValidating(false);
    }
  };

  const handleRunConfigured = async () => {
    if (!configScenario) return;
    try {
      const overrides = buildCurrentOverrides();
      const run = await executeMutation.mutateAsync({
        id: configScenario.id,
        overrides: Object.keys(overrides).length > 0 ? overrides : undefined,
      });
      toast({
        title: 'Scenario Queued',
        message: `Experiment run ${run.id} started.`,
        type: 'success',
      });
      setConfigScenario(null);
      navigate(`/runs/${run.id}`);
    } catch (err: any) {
      toast({
        title: 'Execution Failed',
        message: err.message || 'Could not execute scenario',
        type: 'error',
      });
    }
  };

  const handleQuickRunDefault = async (scenario: ScenarioResponse) => {
    try {
      const run = await executeMutation.mutateAsync({
        id: scenario.id,
      });
      toast({
        title: 'Scenario Started',
        message: `Running ${scenario.name} (run ${run.id}).`,
        type: 'success',
      });
      navigate(`/runs/${run.id}`);
    } catch (err: any) {
      toast({
        title: 'Execution Error',
        message: err.message || 'Failed to start scenario',
        type: 'error',
      });
    }
  };

  const handleSaveAsProfile = async () => {
    if (!saveProfileScenario) return;
    try {
      const overrides = configScenario && configScenario.id === saveProfileScenario.id
        ? buildCurrentOverrides()
        : undefined;

      const profile = await saveProfileMutation.mutateAsync({
        id: saveProfileScenario.id,
        body: {
          name: profileName.trim() || undefined,
          description: profileDescription.trim() || undefined,
          overrides,
        },
      });

      toast({
        title: 'Profile Created',
        message: `Saved as reusable profile "${profile.name}".`,
        type: 'success',
      });
      setSaveProfileScenario(null);
    } catch (err: any) {
      toast({
        title: 'Save Failed',
        message: err.message || 'Could not save profile',
        type: 'error',
      });
    }
  };

  const getCategoryColor = (
    cat: ScenarioCategory
  ): 'neutral' | 'blue' | 'emerald' | 'amber' | 'rose' | 'indigo' | 'purple' => {
    switch (cat) {
      case 'latency':
        return 'blue';
      case 'jitter':
        return 'amber';
      case 'bandwidth':
        return 'indigo';
      case 'timeout':
        return 'rose';
      case 'reset':
        return 'rose';
      case 'compound':
        return 'purple';
      case 'minimization':
        return 'emerald';
      default:
        return 'neutral';
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-zinc-100">
              Scenario Library
            </h1>
            <Badge variant="blue">Step 12</Badge>
            <Badge variant="neutral" className="text-xs">Immutable Catalog</Badge>
          </div>
          <p className="text-sm text-zinc-400 mt-1">
            Predefined, deterministic network failure scenarios backed by real Toxiproxy fault-injection paths.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link to="/profiles">
            <Button variant="secondary" size="sm" icon={<Layers className="w-4 h-4" />}>
              User Profiles
            </Button>
          </Link>
          <Link to="/experiments/new">
            <Button variant="primary" size="sm" icon={<Play className="w-4 h-4" />}>
              Custom Experiment
            </Button>
          </Link>
        </div>
      </div>

      {/* Category Pills & Search */}
      <div className="space-y-3">
        {/* Category Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-sm scrollbar-thin">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.value}
              onClick={() => {
                setSelectedCategory(cat.value);
                setSelectedTag('');
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                selectedCategory === cat.value
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-surface-raised text-zinc-400 hover:text-zinc-200 hover:bg-surface-border'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Search & Tag Filter Bar */}
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-zinc-500" />
            <input
              type="text"
              placeholder="Search scenarios by name, ID, behavior, or tag..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-surface-raised border border-surface-border rounded-lg text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 transition-colors"
            />
          </div>

          {selectedTag && (
            <div className="flex items-center gap-2 px-3 py-1.5 bg-indigo-950/40 border border-indigo-800/60 rounded-lg text-xs text-indigo-300">
              <Tag className="w-3.5 h-3.5" />
              <span>Tag: {selectedTag}</span>
              <button
                onClick={() => setSelectedTag('')}
                className="hover:text-white font-bold ml-1"
                title="Clear tag filter"
              >
                ×
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Scenario Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <Card key={i} className="p-5 space-y-4">
              <Skeleton className="h-6 w-3/4" />
              <Skeleton className="h-16 w-full" />
              <div className="flex gap-2">
                <Skeleton className="h-5 w-16" />
                <Skeleton className="h-5 w-20" />
              </div>
            </Card>
          ))}
        </div>
      ) : error ? (
        <Card className="p-8 text-center space-y-3 border-rose-900/40 bg-rose-950/10">
          <AlertCircle className="w-8 h-8 text-rose-400 mx-auto" />
          <h3 className="text-base font-semibold text-rose-200">Failed to load scenarios</h3>
          <p className="text-sm text-rose-400/80">{(error as any)?.message || 'Is NetReplay API online?'}</p>
          <Button variant="secondary" size="sm" onClick={() => refetch()}>
            Retry
          </Button>
        </Card>
      ) : filteredScenarios.length === 0 ? (
        <Card className="p-10 text-center space-y-3">
          <BookOpen className="w-10 h-10 text-zinc-600 mx-auto" />
          <h3 className="text-base font-semibold text-zinc-200">No scenarios found</h3>
          <p className="text-sm text-zinc-400 max-w-md mx-auto">
            No predefined scenarios matched your search or category filter. Try clearing your filters.
          </p>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setSearchTerm('');
              setSelectedCategory('all');
              setSelectedTag('');
            }}
          >
            Clear Filters
          </Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredScenarios.map((scenario) => {
            const isAvailable = scenario.isAvailable;
            return (
              <Card
                key={scenario.id}
                className="flex flex-col justify-between p-5 border-surface-border hover:border-zinc-700 transition-all shadow-md group"
              >
                <div className="space-y-3.5">
                  {/* Top Bar: Category, ID, Engine Badge */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={getCategoryColor(scenario.category)}>
                        {scenario.category.toUpperCase()}
                      </Badge>
                      <span className="text-[11px] font-mono text-zinc-500 bg-surface px-1.5 py-0.5 rounded border border-surface-border">
                        v{scenario.version}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {isAvailable ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 bg-emerald-950/40 border border-emerald-800/50 px-2 py-0.5 rounded-full">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                          Ready
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400 bg-amber-950/40 border border-amber-800/50 px-2 py-0.5 rounded-full">
                          <AlertCircle className="w-3 h-3" />
                          Unavailable
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Title & Description */}
                  <div>
                    <h3 className="text-base font-semibold text-zinc-100 group-hover:text-indigo-400 transition-colors">
                      {scenario.name}
                    </h3>
                    <p className="text-xs font-mono text-zinc-500 mt-0.5">{scenario.id}</p>
                    <p className="text-xs text-zinc-300 mt-2 line-clamp-2 leading-relaxed">
                      {scenario.description}
                    </p>
                  </div>

                  {/* Expected Behavior Callout */}
                  <div className="p-2.5 rounded-lg bg-surface border border-surface-border/80 text-[11px] space-y-1">
                    <div className="flex items-center gap-1 text-zinc-400 font-medium">
                      <Sparkles className="w-3 h-3 text-indigo-400" />
                      <span>Expected Observation:</span>
                    </div>
                    <p className="text-zinc-300 line-clamp-2 leading-relaxed">
                      {scenario.expectedBehavior}
                    </p>
                  </div>

                  {/* Faults & Specs Pill Row */}
                  <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
                    <div className="p-2 rounded bg-surface border border-surface-border">
                      <span className="text-zinc-500 block text-[10px] uppercase font-semibold">Fault Configuration</span>
                      <span className="text-zinc-200 font-medium">
                        {scenario.faults.length === 0
                          ? 'Zero Fault (Baseline)'
                          : scenario.faults.map((f) => {
                              if (f.type === 'latency') return `+${(f as any).latencyMs}ms`;
                              if (f.type === 'bandwidth') return `${(f as any).rateKbps} kbps`;
                              if (f.type === 'timeout') return `${(f as any).timeoutMs}ms TO`;
                              if (f.type === 'reset' || f.type === 'reset_peer') return 'TCP RST';
                              return f.type;
                            }).join(' + ')}
                      </span>
                    </div>

                    <div className="p-2 rounded bg-surface border border-surface-border">
                      <span className="text-zinc-500 block text-[10px] uppercase font-semibold">Workload Profile</span>
                      <span className="text-zinc-200 font-medium">
                        {scenario.requestCount} requests • {scenario.requestTimeoutMs}ms TO
                      </span>
                    </div>
                  </div>

                  {/* Tags */}
                  {scenario.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {scenario.tags.map((tag) => (
                        <button
                          key={tag}
                          onClick={() => setSelectedTag(tag)}
                          className="text-[10px] text-zinc-400 bg-surface hover:text-zinc-200 px-1.5 py-0.5 rounded border border-surface-border transition-colors"
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Card Actions */}
                <div className="pt-4 mt-4 border-t border-surface-border flex items-center justify-between gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => openSaveProfileModal(scenario)}
                    title="Clone scenario into a customizable user profile"
                    icon={<Copy className="w-3.5 h-3.5" />}
                  >
                    Clone
                  </Button>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => openConfigModal(scenario)}
                      icon={<Sliders className="w-3.5 h-3.5" />}
                    >
                      Configure
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!isAvailable || executeMutation.isPending}
                      onClick={() => handleQuickRunDefault(scenario)}
                      icon={<Play className="w-3.5 h-3.5" />}
                    >
                      Run
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Configuration & Override Modal */}
      {configScenario && (
        <Dialog
          isOpen={Boolean(configScenario)}
          onClose={() => setConfigScenario(null)}
          title={
            <div className="flex items-center gap-2">
              <Sliders className="w-5 h-5 text-indigo-400" />
              <span>Configure Scenario: {configScenario.name}</span>
            </div>
          }
          description="Adjust validated parameter overrides before executing this scenario snapshot."
          maxWidth="lg"
        >
          <div className="space-y-4 py-2">
            {/* Safety notice */}
            <div className="p-3 bg-indigo-950/30 border border-indigo-800/40 rounded-lg text-xs text-indigo-200 space-y-1">
              <div className="font-semibold flex items-center gap-1.5 text-indigo-300">
                <ShieldCheck className="w-4 h-4" />
                Immutable Built-in Definition
              </div>
              <p>
                Overrides will produce an immutable configuration snapshot for this experiment without altering the built-in catalog.
              </p>
            </div>

            {/* Parameter Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {configScenario.editableParameters.latencyMs && (
                <div>
                  <label className="block text-zinc-400 font-medium mb-1">
                    Latency (ms) [0 - 30,000]
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={30000}
                    value={overrideLatencyMs ?? ''}
                    onChange={(e) => setOverrideLatencyMs(e.target.value ? Number(e.target.value) : undefined)}
                  />
                </div>
              )}

              {configScenario.editableParameters.jitterMs && (
                <div>
                  <label className="block text-zinc-400 font-medium mb-1">
                    Jitter (ms) [0 - 15,000]
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={15000}
                    value={overrideJitterMs ?? ''}
                    onChange={(e) => setOverrideJitterMs(e.target.value ? Number(e.target.value) : undefined)}
                  />
                </div>
              )}

              {configScenario.editableParameters.rateKbps && (
                <div>
                  <label className="block text-zinc-400 font-medium mb-1">
                    Bandwidth Rate (kbps) [1 - 1,000,000]
                  </label>
                  <Input
                    type="number"
                    min={1}
                    max={1000000}
                    value={overrideRateKbps ?? ''}
                    onChange={(e) => setOverrideRateKbps(e.target.value ? Number(e.target.value) : undefined)}
                  />
                </div>
              )}

              <div>
                <label className="block text-zinc-400 font-medium mb-1">
                  Request Count [1 - 100]
                </label>
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={overrideRequestCount ?? ''}
                  onChange={(e) => setOverrideRequestCount(e.target.value ? Number(e.target.value) : undefined)}
                />
              </div>

              <div>
                <label className="block text-zinc-400 font-medium mb-1">
                  Request Timeout (ms) [100 - 30,000]
                </label>
                <Input
                  type="number"
                  min={100}
                  max={30000}
                  value={overrideTimeoutMs ?? ''}
                  onChange={(e) => setOverrideTimeoutMs(e.target.value ? Number(e.target.value) : undefined)}
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-zinc-400 font-medium mb-1">
                  Target Path (must start with /)
                </label>
                <Input
                  type="text"
                  placeholder="/api/demo"
                  value={overrideTargetPath}
                  onChange={(e) => setOverrideTargetPath(e.target.value)}
                />
              </div>
            </div>

            {/* Validation Actions & Results */}
            <div className="pt-2">
              <div className="flex items-center justify-between pb-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleValidate}
                  disabled={isValidating}
                  icon={<ShieldCheck className="w-4 h-4" />}
                >
                  {isValidating ? 'Validating...' : 'Validate Parameters'}
                </Button>

                {validationResult && (
                  <Badge variant={validationResult.valid ? 'emerald' : 'rose'}>
                    {validationResult.valid ? 'Snapshot Valid' : 'Invalid Parameters'}
                  </Badge>
                )}
              </div>

              {validationResult && (
                <div
                  className={`p-3 rounded-lg border text-xs space-y-1 ${
                    validationResult.valid
                      ? 'bg-emerald-950/20 border-emerald-800/40 text-emerald-300'
                      : 'bg-rose-950/20 border-rose-800/40 text-rose-300'
                  }`}
                >
                  {validationResult.valid ? (
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                      <span>
                        Engine <strong>{validationResult.engine}</strong> is healthy and supports all required capabilities.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 font-semibold">
                        <AlertCircle className="w-4 h-4 text-rose-400" />
                        <span>Validation Errors:</span>
                      </div>
                      <ul className="list-disc list-inside space-y-0.5 pl-1">
                        {validationResult.errors.map((e, idx) => (
                          <li key={idx}>{e}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer Buttons */}
            <div className="flex items-center justify-end gap-2 pt-4 border-t border-surface-border">
              <Button variant="ghost" size="sm" onClick={() => setConfigScenario(null)}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  openSaveProfileModal(configScenario);
                }}
                icon={<Copy className="w-3.5 h-3.5" />}
              >
                Save as Profile
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={executeMutation.isPending}
                onClick={handleRunConfigured}
                icon={<Play className="w-4 h-4" />}
              >
                {executeMutation.isPending ? 'Queuing Run...' : 'Execute Scenario'}
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {/* Save as User Profile Modal */}
      {saveProfileScenario && (
        <Dialog
          isOpen={Boolean(saveProfileScenario)}
          onClose={() => setSaveProfileScenario(null)}
          title={
            <div className="flex items-center gap-2">
              <Copy className="w-5 h-5 text-indigo-400" />
              <span>Clone to User Profile</span>
            </div>
          }
          description="Create an editable user-owned Profile record in the NetReplay database based on this scenario."
          maxWidth="md"
        >
          <div className="space-y-4 py-2 text-xs">
            <div>
              <label className="block text-zinc-400 font-medium mb-1">
                Profile Name
              </label>
              <Input
                type="text"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="My Custom Scenario"
              />
            </div>

            <div>
              <label className="block text-zinc-400 font-medium mb-1">
                Description
              </label>
              <textarea
                rows={3}
                value={profileDescription}
                onChange={(e) => setProfileDescription(e.target.value)}
                placeholder="Notes about when to run this experiment..."
                className="w-full px-3 py-2 bg-surface-raised border border-surface-border rounded-lg text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none focus:ring-1 focus:ring-indigo-500 focus:border-indigo-500 transition-colors"
              />
            </div>

            <div className="p-3 bg-surface border border-surface-border rounded-lg text-zinc-400 space-y-1">
              <span className="font-semibold text-zinc-300 block">Cloning Details:</span>
              <p>Base Scenario: <strong className="text-zinc-200">{saveProfileScenario.name}</strong> ({saveProfileScenario.id})</p>
              <p>Target Engine: <strong className="text-zinc-200">{saveProfileScenario.engine}</strong></p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-surface-border">
              <Button variant="ghost" size="sm" onClick={() => setSaveProfileScenario(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={saveProfileMutation.isPending || !profileName.trim()}
                onClick={handleSaveAsProfile}
                icon={<Copy className="w-3.5 h-3.5" />}
              >
                {saveProfileMutation.isPending ? 'Saving Profile...' : 'Save Profile'}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
};
