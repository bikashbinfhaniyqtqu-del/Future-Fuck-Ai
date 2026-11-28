import { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  ChatMessage,
  ChatThread,
  clampText,
  createShareId,
  ModelId,
  PromptCategory,
  PromptTemplate,
  SCHEMA_LIMITS,
  SharedThreadSnapshot,
  ThinkingMode,
} from '../types/ai';

function toMillis(value: unknown): number {
  if (value instanceof Timestamp) {
    return value.toMillis();
  }
  if (value && typeof value === 'object' && 'toMillis' in value && typeof (value as { toMillis: () => number }).toMillis === 'function') {
    return (value as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export async function upsertUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  const displayName = clampText(
    user.displayName || user.email?.split('@')[0] || 'User',
    SCHEMA_LIMITS.DISPLAY_NAME_MAX
  );
  const email = clampText(user.email || 'user@example.com', SCHEMA_LIMITS.EMAIL_MAX);
  const photoURL = user.photoURL
    ? clampText(user.photoURL, SCHEMA_LIMITS.PHOTO_URL_MAX)
    : undefined;

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName,
        email,
        preferredModel: 'Future Fuck Auto' satisfies ModelId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoURL) {
        payload.photoURL = photoURL;
      }
      await setDoc(userRef, payload);
    } else {
      const updatePayload: Record<string, unknown> = {
        displayName,
        email,
        updatedAt: serverTimestamp(),
      };
      if (photoURL) {
        updatePayload.photoURL = photoURL;
      }
      await updateDoc(userRef, updatePayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updatePreferredModel(uid: string, model: ModelId): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      preferredModel: model,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeThreads(
  uid: string,
  onData: (threads: ChatThread[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${uid}/threads`;
  const q = query(
    collection(db, 'users', uid, 'threads'),
    where('ownerId', '==', uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ChatThread[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id ?? d.id),
            ownerId: String(data.ownerId ?? uid),
            title: String(data.title ?? 'Untitled conversation'),
            model: String(data.model ?? 'Future Fuck Auto').slice(0, 120),
            thinkingMode: (data.thinkingMode === 'high' ? 'high' : 'standard') as ThinkingMode,
            systemPrompt: String(data.systemPrompt ?? ''),
            messageCount: Number(data.messageCount ?? 0),
            isPinned: Boolean(data.isPinned),
            createdAtMs: toMillis(data.createdAt),
            updatedAtMs: toMillis(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeMessages(
  uid: string,
  threadId: string,
  onData: (messages: ChatMessage[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${uid}/threads/${threadId}/messages`;
  const q = query(
    collection(db, 'users', uid, 'threads', threadId, 'messages'),
    where('ownerId', '==', uid),
    where('threadId', '==', threadId)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ChatMessage[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id ?? d.id),
            ownerId: String(data.ownerId ?? uid),
            threadId: String(data.threadId ?? threadId),
            role: (data.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
            content: String(data.content ?? ''),
            thinkingContent: String(data.thinkingContent ?? ''),
            model: String(data.model ?? 'Future Fuck Auto').slice(0, 120),
            thinkingLevel: (data.thinkingLevel === 'HIGH' ? 'HIGH' : 'DEFAULT') as 'DEFAULT' | 'HIGH',
            hasAttachment: Boolean(data.hasAttachment),
            createdAtMs: toMillis(data.createdAt),
          };
        })
        .sort((a, b) => a.createdAtMs - b.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createThreadWithFirstMessage(
  uid: string,
  thread: Omit<ChatThread, 'createdAtMs' | 'updatedAtMs'>,
  message: Omit<ChatMessage, 'createdAtMs'>
): Promise<void> {
  const path = `users/${uid}/threads/${thread.id}`;
  try {
    const batch = writeBatch(db);
    const threadRef = doc(db, 'users', uid, 'threads', thread.id);
    const msgRef = doc(db, 'users', uid, 'threads', thread.id, 'messages', message.id);

    batch.set(threadRef, {
      id: thread.id,
      ownerId: uid,
      title: clampText(thread.title || 'New conversation', SCHEMA_LIMITS.THREAD_TITLE_MAX),
      model: thread.model,
      thinkingMode: thread.thinkingMode,
      systemPrompt: clampText(thread.systemPrompt || '', SCHEMA_LIMITS.SYSTEM_PROMPT_MAX).slice(
        0,
        SCHEMA_LIMITS.SYSTEM_PROMPT_MAX
      ),
      messageCount: 1,
      isPinned: Boolean(thread.isPinned),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(msgRef, {
      id: message.id,
      ownerId: uid,
      threadId: thread.id,
      role: message.role,
      content: clampText(message.content || ' ', SCHEMA_LIMITS.MESSAGE_CONTENT_MAX),
      thinkingContent: (message.thinkingContent || '').slice(0, SCHEMA_LIMITS.THINKING_CONTENT_MAX),
      model: String(message.model || 'Future Fuck Auto').slice(0, 120),
      thinkingLevel: message.thinkingLevel,
      hasAttachment: Boolean(message.hasAttachment),
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function appendMessageAndTouchThread(
  uid: string,
  threadId: string,
  message: Omit<ChatMessage, 'createdAtMs'>,
  nextMessageCount: number,
  extraUpdates?: { model?: ModelId; thinkingMode?: ThinkingMode; title?: string }
): Promise<void> {
  const path = `users/${uid}/threads/${threadId}/messages/${message.id}`;
  try {
    const batch = writeBatch(db);
    const threadRef = doc(db, 'users', uid, 'threads', threadId);
    const msgRef = doc(db, 'users', uid, 'threads', threadId, 'messages', message.id);

    batch.set(msgRef, {
      id: message.id,
      ownerId: uid,
      threadId,
      role: message.role,
      content: clampText(message.content || ' ', SCHEMA_LIMITS.MESSAGE_CONTENT_MAX),
      thinkingContent: (message.thinkingContent || '').slice(0, SCHEMA_LIMITS.THINKING_CONTENT_MAX),
      model: String(message.model || 'Future Fuck Auto').slice(0, 120),
      thinkingLevel: message.thinkingLevel,
      hasAttachment: Boolean(message.hasAttachment),
      createdAt: serverTimestamp(),
    });

    const threadUpdate: Record<string, unknown> = {
      messageCount: Math.min(Math.max(1, nextMessageCount), SCHEMA_LIMITS.MAX_MESSAGES_PER_THREAD),
      updatedAt: serverTimestamp(),
    };
    if (extraUpdates?.model && extraUpdates?.thinkingMode) {
      threadUpdate.model = extraUpdates.model;
      threadUpdate.thinkingMode = extraUpdates.thinkingMode;
    }
    if (extraUpdates?.title) {
      threadUpdate.title = clampText(extraUpdates.title, SCHEMA_LIMITS.THREAD_TITLE_MAX);
    }

    batch.update(threadRef, threadUpdate);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateThreadFields(
  uid: string,
  threadId: string,
  updates: Partial<Pick<ChatThread, 'title' | 'isPinned' | 'model' | 'thinkingMode' | 'systemPrompt'>>
): Promise<void> {
  const path = `users/${uid}/threads/${threadId}`;
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (typeof updates.title === 'string') {
      payload.title = clampText(updates.title || 'Untitled', SCHEMA_LIMITS.THREAD_TITLE_MAX);
    }
    if (typeof updates.isPinned === 'boolean') {
      payload.isPinned = updates.isPinned;
    }
    if (updates.model && updates.thinkingMode) {
      payload.model = updates.model;
      payload.thinkingMode = updates.thinkingMode;
    }
    if (typeof updates.systemPrompt === 'string') {
      payload.systemPrompt = updates.systemPrompt.trim().slice(0, SCHEMA_LIMITS.SYSTEM_PROMPT_MAX);
    }
    await updateDoc(doc(db, 'users', uid, 'threads', threadId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteThreadAndMessages(uid: string, threadId: string): Promise<void> {
  const path = `users/${uid}/threads/${threadId}`;
  try {
    const msgsQuery = query(
      collection(db, 'users', uid, 'threads', threadId, 'messages'),
      where('ownerId', '==', uid),
      where('threadId', '==', threadId)
    );
    const msgsSnap = await getDocs(msgsQuery);
    const docsToDelete = msgsSnap.docs;

    for (let i = 0; i < docsToDelete.length; i += 400) {
      const batch = writeBatch(db);
      const chunk = docsToDelete.slice(i, i + 400);
      for (const msgDoc of chunk) {
        batch.delete(msgDoc.ref);
      }
      await batch.commit();
    }

    await deleteDoc(doc(db, 'users', uid, 'threads', threadId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribePrompts(
  uid: string,
  onData: (prompts: PromptTemplate[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${uid}/prompts`;
  const q = query(
    collection(db, 'users', uid, 'prompts'),
    where('ownerId', '==', uid)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: PromptTemplate[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          return {
            id: String(data.id ?? d.id),
            ownerId: String(data.ownerId ?? uid),
            title: String(data.title ?? 'Untitled prompt'),
            category: (['General', 'Engineering', 'Research', 'Creative'].includes(String(data.category))
              ? data.category
              : 'General') as PromptCategory,
            promptText: String(data.promptText ?? ''),
            recommendedMode: (data.recommendedMode === 'high' ? 'high' : 'standard') as ThinkingMode,
            createdAtMs: toMillis(data.createdAt),
            updatedAtMs: toMillis(data.updatedAt),
          };
        })
        .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function savePromptTemplate(
  uid: string,
  prompt: Omit<PromptTemplate, 'ownerId' | 'createdAtMs' | 'updatedAtMs'>
): Promise<void> {
  const path = `users/${uid}/prompts/${prompt.id}`;
  try {
    await setDoc(doc(db, 'users', uid, 'prompts', prompt.id), {
      id: prompt.id,
      ownerId: uid,
      title: clampText(prompt.title || 'Saved Prompt', SCHEMA_LIMITS.PROMPT_TITLE_MAX),
      category: prompt.category,
      promptText: clampText(prompt.promptText || ' ', SCHEMA_LIMITS.PROMPT_TEXT_MAX),
      recommendedMode: prompt.recommendedMode,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePromptTemplate(
  uid: string,
  promptId: string,
  updates: Pick<PromptTemplate, 'title' | 'category' | 'promptText' | 'recommendedMode'>
): Promise<void> {
  const path = `users/${uid}/prompts/${promptId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'prompts', promptId), {
      title: clampText(updates.title || 'Saved Prompt', SCHEMA_LIMITS.PROMPT_TITLE_MAX),
      category: updates.category,
      promptText: clampText(updates.promptText || ' ', SCHEMA_LIMITS.PROMPT_TEXT_MAX),
      recommendedMode: updates.recommendedMode,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deletePromptTemplate(uid: string, promptId: string): Promise<void> {
  const path = `users/${uid}/prompts/${promptId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'prompts', promptId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createSharedThreadSnapshot(
  uid: string,
  thread: ChatThread,
  messages: ChatMessage[]
): Promise<string> {
  const shareId = createShareId();
  const path = `sharedThreads/${shareId}`;
  const clampedMessages = messages.slice(0, SCHEMA_LIMITS.MAX_MESSAGES_PER_THREAD);
  if (clampedMessages.length === 0) {
    throw new Error('Cannot share an empty conversation.');
  }

  try {
    const firstChunk = clampedMessages.slice(0, 390);
    const firstBatch = writeBatch(db);
    const shareRef = doc(db, 'sharedThreads', shareId);

    firstBatch.set(shareRef, {
      id: shareId,
      ownerId: uid,
      sourceThreadId: thread.id,
      title: clampText(thread.title || 'Shared conversation', SCHEMA_LIMITS.THREAD_TITLE_MAX),
      model: String(thread.model || 'Future Fuck Auto').slice(0, 120),
      thinkingMode: thread.thinkingMode,
      messageCount: clampedMessages.length,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    firstChunk.forEach((msg, idx) => {
      const msgRef = doc(db, 'sharedThreads', shareId, 'messages', msg.id);
      firstBatch.set(msgRef, {
        id: msg.id,
        ownerId: uid,
        shareId,
        orderIndex: idx,
        role: msg.role,
        content: clampText(msg.content || ' ', SCHEMA_LIMITS.MESSAGE_CONTENT_MAX),
        thinkingContent: (msg.thinkingContent || '').slice(0, SCHEMA_LIMITS.THINKING_CONTENT_MAX),
        model: String(msg.model || 'Future Fuck Auto').slice(0, 120),
        thinkingLevel: msg.thinkingLevel,
        hasAttachment: Boolean(msg.hasAttachment),
        createdAt: serverTimestamp(),
      });
    });

    await firstBatch.commit();

    for (let i = 390; i < clampedMessages.length; i += 400) {
      const chunk = clampedMessages.slice(i, i + 400);
      const nextBatch = writeBatch(db);
      chunk.forEach((msg, offset) => {
        const msgRef = doc(db, 'sharedThreads', shareId, 'messages', msg.id);
        nextBatch.set(msgRef, {
          id: msg.id,
          ownerId: uid,
          shareId,
          orderIndex: i + offset,
          role: msg.role,
          content: clampText(msg.content || ' ', SCHEMA_LIMITS.MESSAGE_CONTENT_MAX),
          thinkingContent: (msg.thinkingContent || '').slice(0, SCHEMA_LIMITS.THINKING_CONTENT_MAX),
          model: String(msg.model || 'Future Fuck Auto').slice(0, 120),
          thinkingLevel: msg.thinkingLevel,
          hasAttachment: Boolean(msg.hasAttachment),
          createdAt: serverTimestamp(),
        });
      });
      await nextBatch.commit();
    }

    return shareId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function getSharedThreadSnapshot(
  shareId: string
): Promise<SharedThreadSnapshot | null> {
  if (!/^[a-zA-Z0-9_-]{16,128}$/.test(shareId)) {
    return null;
  }
  const path = `sharedThreads/${shareId}`;
  try {
    const shareSnap = await getDoc(doc(db, 'sharedThreads', shareId));
    if (!shareSnap.exists()) {
      return null;
    }
    const data = shareSnap.data();

    const msgsQuery = query(
      collection(db, 'sharedThreads', shareId, 'messages'),
      where('shareId', '==', shareId)
    );
    const msgsSnap = await getDocs(msgsQuery);
    const messages: ChatMessage[] = msgsSnap.docs
      .map((d) => {
        const m = d.data();
        return {
          id: String(m.id ?? d.id),
          ownerId: String(m.ownerId ?? ''),
          threadId: shareId,
          role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
          content: String(m.content ?? ''),
          thinkingContent: String(m.thinkingContent ?? ''),
          model: String(m.model ?? 'Future Fuck Auto').slice(0, 120),
          thinkingLevel: (m.thinkingLevel === 'HIGH' ? 'HIGH' : 'DEFAULT') as 'DEFAULT' | 'HIGH',
          hasAttachment: Boolean(m.hasAttachment),
          createdAtMs: Number(m.orderIndex ?? 0),
        };
      })
      .sort((a, b) => a.createdAtMs - b.createdAtMs);

    return {
      id: String(data.id ?? shareId),
      ownerId: String(data.ownerId ?? ''),
      sourceThreadId: String(data.sourceThreadId ?? ''),
      title: String(data.title ?? 'Shared conversation'),
      model: String(data.model ?? 'Future Fuck Auto'),
      thinkingMode: (data.thinkingMode === 'high' ? 'high' : 'standard') as ThinkingMode,
      messageCount: Number(data.messageCount ?? messages.length),
      createdAtMs: toMillis(data.createdAt),
      messages,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function revokeSharedThreadSnapshot(uid: string, shareId: string): Promise<void> {
  const path = `sharedThreads/${shareId}`;
  try {
    const msgsQuery = query(
      collection(db, 'sharedThreads', shareId, 'messages'),
      where('ownerId', '==', uid),
      where('shareId', '==', shareId)
    );
    const msgsSnap = await getDocs(msgsQuery);
    const docsToDelete = msgsSnap.docs;

    for (let i = 0; i < docsToDelete.length; i += 400) {
      const batch = writeBatch(db);
      for (const msgDoc of docsToDelete.slice(i, i + 400)) {
        batch.delete(msgDoc.ref);
      }
      await batch.commit();
    }

    await deleteDoc(doc(db, 'sharedThreads', shareId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
