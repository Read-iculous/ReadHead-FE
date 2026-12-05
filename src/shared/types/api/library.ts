export interface PageData<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}
export interface Conversation {
  id: string;
  title: string;
  page_url: string | null;
  page_title: string | null;
  reading_session_id: string | null;
  version: number;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}
export interface Message {
  id: string;
  sender_role: string;
  content: string;
  selected_context: string | null;
  provider_used: string | null;
  model_used: string | null;
  is_grounded: boolean;
  uncertainty_flag: boolean;
  grounding_notes: string | null;
  created_at: string;
}
export type HighlightColor = "yellow" | "green" | "blue" | "pink";
export interface Highlight {
  id: string;
  page_url: string;
  highlighted_text: string;
  user_note: string | null;
  color: HighlightColor;
  version: number;
  is_deleted: boolean;
  created_at: string;
  updated_at: string;
}
export interface ReadingVisit {
  id: string;
  page_url: string;
  page_title: string | null;
  cached_summary: string | null;
  reading_time_seconds: number;
  visited_at: string;
}
export interface QuizQuestion {
  question_id: number;
  question_text: string;
  options: string[];
  correct_option?: number;
  selected_option?: number;
  is_correct?: boolean;
  explanation?: string;
}
export interface QuizSummary {
  id: string;
  page_url: string;
  page_title: string | null;
  total_questions: number;
  score: number | null;
  is_submitted: boolean;
  created_at: string;
  submitted_at: string | null;
}
export interface QuizDetail extends Omit<QuizSummary, "total_questions"> {
  questions: QuizQuestion[];
  total: number;
}
export interface QuizResult {
  score: number;
  total: number;
  review: {
    question_id: number;
    selected_option: number;
    correct_option: number;
    is_correct: boolean;
    explanation: string;
  }[];
}
export interface ReadingStats {
  articles_count: number;
  total_reading_time_seconds: number;
  top_domains: {
    domain: string;
    visits: number;
    reading_time_seconds: number;
  }[];
  recent: Omit<ReadingVisit, "cached_summary">[];
}
export interface QuizStats {
  days: { date: string; attempts: number; avg_score: number }[];
  overall: { total_submitted: number; avg_score: number };
}
export interface Usage {
  period: string;
  items: {
    date: string;
    provider: string;
    model: string;
    request_count: number;
    input_tokens: number;
    output_tokens: number;
  }[];
}
export interface ReadingInsights {
  items: {
    domain: string;
    avg_quiz_score: number | null;
    quiz_trend: "improving" | "stable" | "declining";
    assist_request_rate: number;
    difficulty_signal: "none" | "low" | "medium" | "high";
    sample_size: number;
    has_sufficient_data: boolean;
  }[];
}
