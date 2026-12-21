export type PageTransition = { page: number; restorePage: number };

export function transitionListPage(
  previousQuery: string,
  nextQuery: string,
  currentPage: number,
  restorePage: number,
  pageCount: number,
): PageTransition {
  const lastPage = Math.max(0, pageCount - 1);
  const hadQuery = Boolean(previousQuery.trim());
  const hasQuery = Boolean(nextQuery.trim());
  if (!hadQuery && hasQuery) restorePage = currentPage;
  if (hadQuery && !hasQuery) return { page: Math.min(restorePage, lastPage), restorePage };
  return { page: Math.min(currentPage, lastPage), restorePage };
}