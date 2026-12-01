import type { ClassifierSettings, Message, TopicThread } from '../src/types/nexus.ts';

const STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'your', 'just',
  'about', 'into', 'will', 'what', 'when', 'where', 'which', 'been', 'were',
  'they', 'their', 'them', 'then', 'than', 'also', 'some', 'more', 'very',
  'here', 'there', 'hello', 'hey', 'thanks', 'thank', 'please', 'could',
  'would', 'should', 'can', 'you', 'are', 'was', 'but', 'not', 'all', 'out',
  'let', 'get', 'got', 'see', 'how', 'our', 'yes', 'okay', 'sure', 're', 'fwd'
]);

export function tokenizeText(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

export function normalizeEmailSubject(subject: string | null | undefined): string {
  if (!subject) return '';
  return subject
    .replace(/^(?:(?:re|fw|fwd)\s*:\s*)+/gi, '')
    .trim();
}

export interface ClassificationResult {
  assignedThreadId: string;
  suggestedThreadId: string | null;
  confidence: number;
  reason: string;
}

export function classifyMessageLocally(params: {
  bodyText: string;
  subject?: string | null;
  threadsForContact: TopicThread[];
  messagesForContact: Message[];
  settings: ClassifierSettings;
}): ClassificationResult {
  const { bodyText, subject, threadsForContact, messagesForContact, settings } = params;
  const generalThread = threadsForContact.find((t) => t.is_general) ?? threadsForContact[0];

  if (!generalThread) {
    throw new Error('Contact has no General topic thread');
  }

  const normalizedSubject = normalizeEmailSubject(subject);
  if (normalizedSubject) {
    const exactSubjectMatch = threadsForContact.find(
      (t) => !t.is_general && t.title.toLowerCase() === normalizedSubject.toLowerCase()
    );
    if (exactSubjectMatch) {
      return {
        assignedThreadId:
          settings.mode === 'auto_sort' ? exactSubjectMatch.id : generalThread.id,
        suggestedThreadId: exactSubjectMatch.id,
        confidence: 0.96,
        reason: `Email subject anchor "${normalizedSubject}"`,
      };
    }
  }

  const candidateThreads = threadsForContact.filter((t) => !t.is_general);
  if (candidateThreads.length === 0) {
    return {
      assignedThreadId: generalThread.id,
      suggestedThreadId: null,
      confidence: 1.0,
      reason: 'Defaulted to General (no topic threads yet)',
    };
  }

  const inputTokens = new Set(tokenizeText(`${normalizedSubject} ${bodyText}`));
  if (inputTokens.size === 0) {
    return {
      assignedThreadId: generalThread.id,
      suggestedThreadId: null,
      confidence: 0.35,
      reason: 'Insufficient signal; routed to General',
    };
  }

  let bestThread: TopicThread | null = null;
  let bestScore = 0;
  let matchedTerms: string[] = [];

  for (const thread of candidateThreads) {
    const threadMessages = messagesForContact.filter((m) => m.topic_thread_id === thread.id);
    const corpusText = [
      thread.title,
      thread.title, // boost title weight
      ...thread.keywords,
      ...thread.keywords,
      ...threadMessages.slice(-6).map((m) => `${m.subject ?? ''} ${m.body_text}`),
    ].join(' ');

    const threadTokens = new Set(tokenizeText(corpusText));
    const titleTokens = new Set(tokenizeText(thread.title));
    const keywordTokens = new Set(thread.keywords.flatMap((k) => tokenizeText(k)));

    let weightedHits = 0;
    const currentMatched: string[] = [];

    for (const token of inputTokens) {
      if (titleTokens.has(token)) {
        weightedHits += 2.2;
        currentMatched.push(token);
      } else if (keywordTokens.has(token)) {
        weightedHits += 1.6;
        currentMatched.push(token);
      } else if (threadTokens.has(token)) {
        weightedHits += 1.0;
        currentMatched.push(token);
      }
    }

    const denominator = Math.max(2.5, Math.sqrt(inputTokens.size) * 2.2);
    const rawScore = Math.min(0.95, weightedHits / denominator);

    if (rawScore > bestScore) {
      bestScore = rawScore;
      bestThread = thread;
      matchedTerms = currentMatched.slice(0, 3);
    }
  }

  const roundedConfidence = Math.round(bestScore * 100) / 100;

  if (bestThread && roundedConfidence >= settings.confidence_threshold) {
    const isAuto = settings.mode === 'auto_sort';
    return {
      assignedThreadId: isAuto ? bestThread.id : generalThread.id,
      suggestedThreadId: bestThread.id,
      confidence: roundedConfidence,
      reason: isAuto
        ? `On-device match (${matchedTerms.join(', ')})`
        : `Suggested "${bestThread.title}" (${matchedTerms.join(', ')})`,
    };
  }

  return {
    assignedThreadId: generalThread.id,
    suggestedThreadId: bestThread && roundedConfidence >= 0.35 ? bestThread.id : null,
    confidence: Math.max(0.42, roundedConfidence || 0.48),
    reason: 'Below threshold; routed to General',
  };
}
