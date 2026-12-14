// The API contract is defined once, in the frontend's DTOs, so the two sides can't drift.
// Type-only import: erased at runtime, checked by `npm run typecheck`.
export type {
  LibraryEntry,
  LibraryEntryInput,
  LibraryStatus,
  MovieDetails,
  MovieSummary,
  Paginated,
  Recommendation,
  RecommendationBatch,
  RecommendationRequest,
} from '../../web/src/types'
