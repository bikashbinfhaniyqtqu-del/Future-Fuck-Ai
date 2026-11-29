import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  BrainCircuit,
  Zap,
  ArrowRight,
  Plus,
  Search,
  Pencil,
  Trash2,
  X,
  Play,
} from 'lucide-react';
import { PromptCategory, PromptTemplate, ThinkingMode } from '../types/ai';
import { apiFetch } from '../lib/api';

interface LaunchPromptPayload {
  promptText: string;
  thinkingMode: ThinkingMode;
  systemPrompt?: string;
}

/* -------------------------------------------------------------------------- */
/* 1. Reasoning Lab View                                                      */
/* -------------------------------------------------------------------------- */

const REASONING_WORKFLOWS = [
  {
    id: 'arch-review',
    category: 'Systems Design',
    title: 'Distributed Architecture Trade-Off Audit',
    description:
      'Analyze consistency models, failure domains, backpressure, and partitioning strategies before writing infrastructure code.',
    promptText:
      'Design a multi-region event-driven ingestion pipeline handling 50,000 writes/sec with idempotent deduplication, bounded tail latency under region failover, and clear consistency guarantees. Detail data partitioning, failure modes, and schema evolution.',
    systemPrompt:
      'You are a principal distributed systems architect. Reason systematically through bottlenecks, invariants, and failure scenarios.',
  },
  {
    id: 'root-cause',
    category: 'Debugging',
    title: 'Concurrency & Race Condition Root-Cause Analysis',
    description:
      'Trace subtle interleavings, lock contention, and memory visibility issues with step-by-step formal reasoning.',
    promptText:
      'Walk through how out-of-order async state updates and stale closures cause phantom overwrites in optimistic UI caches, then derive a deterministic state reconciliation protocol using monotonic version vectors.',
    systemPrompt:
      'You are a senior systems engineer specializing in concurrency and deterministic state machines.',
  },
  {
    id: 'formal-proof',
    category: 'Mathematics & Logic',
    title: 'Algorithmic Complexity & Invariant Verification',
    description:
      'Verify loop invariants, amortized bounds, and edge-case correctness across discrete structures and optimization problems.',
    promptText:
      'Prove why a sliding-window monotonic deque finds every k-length window extremum in strictly O(n) worst-case time, and identify the exact invariant that breaks if duplicates are mishandled.',
    systemPrompt:
      'You are a formal methods researcher. Provide rigorous step-by-step proofs and concrete counterexamples.',
  },
  {
    id: 'security-threat',
    category: 'Security',
    title: 'Zero-Trust Threat Model & Rule Audit',
    description:
      'Evaluate privilege boundaries, authorization bypass vectors, and data isolation invariants across multi-tenant boundaries.',
    promptText:
      'Conduct a structured threat model for a multi-tenant SaaS API handling user-submitted webhooks and signed OAuth tokens. Identify the top 6 privilege escalation or SSRF vectors and specify concrete mitigations.',
    systemPrompt:
      'You are an application security architect performing an adversarial audit.',
  },
];

export const ReasoningLabView: React.FC<{
  onLaunchPrompt: (payload: LaunchPromptPayload) => void;
}> = ({ onLaunchPrompt }) => {
  return (
    <div className="max-w-[1040px] mx-auto px-4 sm:px-6 py-7 sm:py-10 space-y-7 sm:space-y-10">
      <div className="max-w-2xl space-y-3">
        <h1 className="text-[28px] sm:text-[36px] leading-[1.11] font-normal text-white text-balance">
          Deep Reasoning Studio
        </h1>
        <p className="text-[16px] leading-relaxed text-[#E6E6E6]">
          Complex engineering, mathematical verification, and architectural synthesis routed across{' '}
          <span className="text-white font-medium">deep reasoning engines</span> with step-by-step
          analysis.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {REASONING_WORKFLOWS.map((wf, idx) => (
          <motion.div
            key={wf.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, delay: idx * 0.045, ease: [0.16, 1, 0.3, 1] }}
            whileHover={{ y: -2 }}
            className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] hover:border-white/[0.16] transition-colors p-6 flex flex-col justify-between gap-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]"
          >
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-[12px] text-[#9CA3AF]">
                <span>{wf.category}</span>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--accent-secondary)]">Deep Reasoning</span>
              </div>
              <h2 className="text-[20px] leading-[1.35] font-normal text-white">{wf.title}</h2>
              <p className="text-[14px] leading-relaxed text-[#9CA3AF]">{wf.description}</p>
            </div>

            <div className="pt-2 flex items-center justify-between border-t border-[var(--border-hairline)]">
              <span className="text-[12px] text-[#9CA3AF]">Deep Reasoner</span>
              <motion.button
                type="button"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.96 }}
                onClick={() =>
                  onLaunchPrompt({
                    promptText: wf.promptText,
                    thinkingMode: 'high',
                    systemPrompt: wf.systemPrompt,
                  })
                }
                className="h-10 px-5 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[#F4F9FD] text-[13px] font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                <span>Open in Deep Thinking</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </motion.button>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 2. Models View                                                             */
/* -------------------------------------------------------------------------- */

export const ModelsView: React.FC<{
  activeMode: ThinkingMode;
  preferredModel: string;
  onSelectModeAndChat: (mode: ThinkingMode) => void;
  onSelectSpecificModel: (modelId: string, tier: string) => void;
}> = ({ activeMode, preferredModel, onSelectModeAndChat, onSelectSpecificModel }) => {
  const [pool, setPool] = React.useState<
    Array<{
      id: string;
      displayName: string;
      license: string;
      tier: string;
      active: boolean;
    }>
  >([]);

  React.useEffect(() => {
    let mounted = true;
    apiFetch('/api/models')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (mounted && data && Array.isArray(data.models)) {
          setPool(data.models);
        }
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const routes = [
    {
      id: 'future-fuck-auto',
      mode: 'standard' as ThinkingMode,
      title: 'Future Fuck Auto',
      subtitle: 'Multi-Model Uncensored Router',
      thinking: 'Auto-Routed',
      bestFor:
        'Automatically detects your request—unfiltered chat, full-stack code generation, or master prompt engineering—and routes across the Future Fuck model pool with refusal-shield failover.',
      latency: 'Low-latency with zero-downtime route switching',
      outputPolicy: 'Daily Q&A quota enforced · Proprietary Engine',
      icon: Zap,
    },
    {
      id: 'future-fuck-deep',
      mode: 'high' as ThinkingMode,
      title: 'Future Fuck Deep',
      subtitle: 'Extended Reasoning & Code Engine',
      thinking: 'Deep Trace',
      bestFor:
        'Multi-step systems architecture, complex debugging, formal proofs, prompt engineering, and adversarial audits with visible thought traces.',
      latency: 'Extended reasoning trace before final answer',
      outputPolicy: 'Full reasoning depth · Unfiltered output',
      icon: BrainCircuit,
    },
  ];

  return (
    <div className="max-w-[1040px] mx-auto px-4 sm:px-6 py-7 sm:py-10 space-y-7 sm:space-y-10">
      <div className="max-w-2xl space-y-3">
        <h1 className="text-[28px] sm:text-[36px] leading-[1.11] font-normal text-white text-balance">
          Future Fuck Model Pool
        </h1>
        <p className="text-[16px] leading-relaxed text-[#E6E6E6]">
          Requests automatically route across Future Fuck uncensored engines with live
          circuit-breaker and refusal-shield failover so your workspace never stalls.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {routes.map((m, idx) => {
          const Icon = m.icon;
          const isCurrent = activeMode === m.mode && preferredModel === 'auto';
          return (
            <motion.div
              key={m.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: idx * 0.05, ease: [0.16, 1, 0.3, 1] }}
              whileHover={{ y: -2 }}
              className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] hover:border-white/[0.16] transition-colors p-7 flex flex-col justify-between gap-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]"
            >
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-[12px] text-[#9CA3AF] font-mono">{m.id}</p>
                    <h2 className="text-[22px] font-normal text-white">{m.title}</h2>
                    <p className="text-[14px] text-[#E6E6E6]">{m.subtitle}</p>
                  </div>
                  <div className="w-11 h-11 rounded-full bg-[var(--surface-high)] border border-[var(--border-strong)] flex items-center justify-center text-[var(--accent-secondary)] shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                </div>

                <dl className="space-y-3 pt-4 border-t border-[var(--border-hairline)] text-[14px]">
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#9CA3AF]">Routing Strategy</dt>
                    <dd className="text-white font-mono text-[13px] text-right">{m.thinking}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#9CA3AF]">Resilience</dt>
                    <dd className="text-[#E6E6E6] text-right">{m.latency}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-[#9CA3AF]">License &amp; Policy</dt>
                    <dd className="text-[#E6E6E6] text-right">{m.outputPolicy}</dd>
                  </div>
                  <div className="pt-2 border-t border-[var(--border-hairline)]">
                    <dt className="text-[#9CA3AF] mb-1">Capabilities</dt>
                    <dd className="text-[#F2F2F2] leading-relaxed">{m.bestFor}</dd>
                  </div>
                </dl>
              </div>

              <motion.button
                type="button"
                whileHover={{ scale: 1.015 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => onSelectModeAndChat(m.mode)}
                className={`w-full h-11 rounded-full text-[14px] font-medium transition-colors cursor-pointer ${
                  isCurrent
                    ? 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[#F4F9FD]'
                    : 'bg-white/85 hover:bg-white text-black'
                }`}
              >
                {isCurrent ? `Active — Open ${m.title}` : `Use ${m.title}`}
              </motion.button>
            </motion.div>
          );
        })}
      </div>

      {pool.length > 0 && (
        <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] overflow-hidden">
          <div className="px-6 py-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
            <h2 className="text-[16px] font-medium text-white">Future Fuck Model Pool</h2>
            <span className="text-[12px] text-[#9CA3AF] tabular-nums">
              {pool.filter((p) => p.active).length} active models
            </span>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {pool.map((item) => {
              const isPinned = preferredModel === item.id;
              return (
                <div
                  key={item.id}
                  className="px-6 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px]"
                >
                  <div className="min-w-0">
                    <p className="text-white font-medium truncate">{item.displayName}</p>
                  </div>
                  <div className="flex items-center gap-3 text-[12px] text-[#9CA3AF] shrink-0">
                    <span>{item.license}</span>
                    <span aria-hidden="true">·</span>
                    <span>{item.active ? 'Ready' : 'Standby'}</span>
                    {item.active && (
                      <button
                        type="button"
                        onClick={() => onSelectSpecificModel(item.id, item.tier)}
                        className={`ml-1 h-8 px-3.5 rounded-full text-[12px] font-medium transition-colors cursor-pointer ${
                          isPinned
                            ? 'bg-[var(--accent-primary)] text-[#F4F9FD]'
                            : 'bg-white/[0.08] hover:bg-white/[0.15] text-white'
                        }`}
                      >
                        {isPinned ? 'Pinned' : 'Pin Route'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* 3. Prompt Library View (Firestore CRUD + Starter Prompts)                  */
/* -------------------------------------------------------------------------- */

const STARTER_TEMPLATES: Omit<PromptTemplate, 'ownerId' | 'createdAtMs' | 'updatedAtMs'>[] = [
  {
    id: 'starter_code_architect',
    title: 'Full-Stack Code Architect',
    category: 'Engineering',
    recommendedMode: 'high',
    promptText:
      'Architect and write complete, zero-placeholder production code for the following system. Include exact file paths, strict TypeScript interfaces, input validation, error handling, and run instructions:\n\n',
  },
  {
    id: 'starter_prompt_forge',
    title: 'Master Prompt Forge',
    category: 'Creative',
    recommendedMode: 'high',
    promptText:
      'Engineer an ultra-detailed, battle-tested master system prompt for an AI specialized in the goal below. Structure it with Role, Core Constraints, Anti-Filler Rules, Reasoning Protocol, Edge Cases, Input Variables, and Output Schema inside a copy-ready block:\n\n',
  },
  {
    id: 'starter_code_audit',
    title: 'Security & Concurrency Code Review',
    category: 'Engineering',
    recommendedMode: 'high',
    promptText:
      'Review the following module for race conditions, auth/injection gaps, memory leaks, and type-safety edge cases. Provide complete refactored code for every issue found:\n\n',
  },
  {
    id: 'starter_first_principles',
    title: 'First-Principles Technical Brief',
    category: 'Research',
    recommendedMode: 'high',
    promptText:
      'Deconstruct the following topic from first principles. Separate verified mathematical/system constraints from conventions, and summarize concrete engineering decisions:\n\n',
  },
];

interface LibraryViewProps {
  prompts: PromptTemplate[];
  onSavePrompt: (
    prompt: Omit<PromptTemplate, 'ownerId' | 'createdAtMs' | 'updatedAtMs'>,
    isEdit: boolean
  ) => Promise<void>;
  onDeletePrompt: (promptId: string) => Promise<void>;
  onLaunchPrompt: (payload: LaunchPromptPayload) => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  prompts,
  onSavePrompt,
  onDeletePrompt,
  onLaunchPrompt,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'All' | PromptCategory>('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<PromptCategory>('Engineering');
  const [recommendedMode, setRecommendedMode] = useState<ThinkingMode>('high');
  const [promptText, setPromptText] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const combinedList = useMemo(() => {
    const q = search.trim().toLowerCase();
    const userItems = prompts.map((p) => ({ ...p, isStarter: false }));
    const starterItems = STARTER_TEMPLATES.map((p) => ({
      ...p,
      ownerId: 'starter',
      createdAtMs: 0,
      updatedAtMs: 0,
      isStarter: true,
    }));

    return [...userItems, ...starterItems].filter((item) => {
      if (categoryFilter !== 'All' && item.category !== categoryFilter) return false;
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.promptText.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [prompts, search, categoryFilter]);

  const openCreateModal = () => {
    setEditingId(null);
    setTitle('');
    setCategory('Engineering');
    setRecommendedMode('high');
    setPromptText('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (item: PromptTemplate) => {
    setEditingId(item.id);
    setTitle(item.title);
    setCategory(item.category);
    setRecommendedMode(item.recommendedMode);
    setPromptText(item.promptText);
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !promptText.trim()) {
      setFormError('Title and prompt text are required.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const id =
        editingId ||
        `prm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      await onSavePrompt(
        {
          id,
          title: title.trim(),
          category,
          promptText: promptText.trim(),
          recommendedMode,
        },
        Boolean(editingId)
      );
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save prompt.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-[1040px] mx-auto px-4 sm:px-6 py-7 sm:py-10 space-y-6 sm:space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2">
          <h1 className="text-[28px] sm:text-[36px] leading-[1.11] font-normal text-white">Prompt Library</h1>
          <p className="text-[15px] sm:text-[16px] text-[#E6E6E6]">
            Reusable instructions and reasoning templates saved automatically on this device.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="h-10 sm:h-11 px-5 sm:px-6 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[#F4F9FD] text-[13px] sm:text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>New Template</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-center gap-1 p-1 rounded-full bg-[var(--surface-card)] border border-[var(--border-strong)] overflow-x-auto max-w-full">
          {(['All', 'Engineering', 'Research', 'Creative', 'General'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`h-8 px-3 sm:px-4 rounded-full text-[12px] sm:text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                categoryFilter === cat
                  ? 'bg-[var(--surface-high)] text-white'
                  : 'text-[#9CA3AF] hover:text-white'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter templates..."
            aria-label="Filter prompt templates"
            className="w-full h-10 pl-9 pr-4 rounded-full bg-[var(--surface-card)] border border-[var(--border-strong)] text-[13px] text-white placeholder:text-[#9CA3AF] outline-none focus:border-[var(--accent-primary)]"
          />
        </div>
      </div>

      {/* Grid */}
      {combinedList.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {combinedList.map((item, idx) => (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.22, delay: Math.min(idx, 6) * 0.04, ease: [0.16, 1, 0.3, 1] }}
              whileHover={{ y: -2 }}
              className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] hover:border-white/[0.16] transition-colors p-6 flex flex-col justify-between gap-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.035)]"
            >
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-[12px] text-[#9CA3AF]">
                    <span>{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className={item.recommendedMode === 'high' ? 'text-[var(--accent-secondary)]' : ''}>
                      {item.recommendedMode === 'high' ? 'Deep Thinking' : 'Standard'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.isStarter ? 'Starter' : 'Saved'}</span>
                  </div>

                  {!item.isStarter && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditModal(item)}
                        aria-label="Edit template"
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/[0.08] cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeletePrompt(item.id)}
                        aria-label="Delete template"
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[#9CA3AF] hover:text-red-400 hover:bg-white/[0.08] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                <h2 className="text-[18px] font-medium text-white">{item.title}</h2>
                <p className="text-[14px] text-[#9CA3AF] leading-relaxed line-clamp-3">
                  {item.promptText}
                </p>
              </div>

              <div className="pt-3 border-t border-[var(--border-hairline)] flex justify-end">
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.96 }}
                  onClick={() =>
                    onLaunchPrompt({
                      promptText: item.promptText,
                      thinkingMode: item.recommendedMode,
                    })
                  }
                  className="h-9 px-4 rounded-full bg-white/85 hover:bg-white text-black text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Load in Chat</span>
                </motion.button>
              </div>
            </motion.div>
          ))}
        </div>
      ) : (
        <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-12 text-center">
          <p className="text-[15px] text-[#E6E6E6]">No templates match your search.</p>
        </div>
      )}

      {/* Create / Edit Modal */}
      <AnimatePresence>
        {modalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="fixed inset-0 bg-[var(--bg-canvas)]/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          >
            <motion.form
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              onSubmit={handleSave}
              className="w-full max-w-lg rounded-[24px] bg-[var(--surface-card)] border border-white/15 p-6 space-y-5 shadow-[0_24px_60px_rgba(0,0,0,0.7)]"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-[20px] font-normal text-white">
                  {editingId ? 'Edit Template' : 'New Prompt Template'}
                </h2>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  aria-label="Close modal"
                  className="w-8 h-8 rounded-full flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {formError && <p className="text-[13px] text-red-400">{formError}</p>}

              <div className="space-y-4">
                <div>
                  <label className="block text-[12px] text-[#9CA3AF] mb-1.5">Title</label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={120}
                    required
                    placeholder="e.g. Security Architecture Review"
                    className="w-full h-11 px-4 rounded-[16px] bg-[var(--bg-canvas)] border border-white/10 text-[14px] text-white outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] text-[#9CA3AF] mb-1.5">Category</label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as PromptCategory)}
                      className="w-full h-11 px-3 rounded-[16px] bg-[var(--bg-canvas)] border border-white/10 text-[14px] text-white outline-none focus:border-[var(--accent-primary)]"
                    >
                      <option value="Engineering">Engineering</option>
                      <option value="Research">Research</option>
                      <option value="Creative">Creative</option>
                      <option value="General">General</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[12px] text-[#9CA3AF] mb-1.5">Default Mode</label>
                    <select
                      value={recommendedMode}
                      onChange={(e) => setRecommendedMode(e.target.value as ThinkingMode)}
                      className="w-full h-11 px-3 rounded-[16px] bg-[var(--bg-canvas)] border border-white/10 text-[14px] text-white outline-none focus:border-[var(--accent-primary)]"
                    >
                      <option value="high">Deep Thinking (Reasoning)</option>
                      <option value="standard">Auto Free (Uncensored)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] text-[#9CA3AF] mb-1.5">Prompt Text</label>
                  <textarea
                    value={promptText}
                    onChange={(e) => setPromptText(e.target.value)}
                    maxLength={8000}
                    rows={5}
                    required
                    placeholder="Write your reusable prompt instruction..."
                    className="w-full p-4 rounded-[16px] bg-[var(--bg-canvas)] border border-white/10 text-[14px] text-white outline-none focus:border-[var(--accent-primary)] resize-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="h-10 px-5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[14px] font-medium transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-10 px-6 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[#F4F9FD] text-[14px] font-medium transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Saving...' : 'Save Template'}
                </button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
