/** When a page's content was made. For Server Components only: they run once per
 *  request, so reading the clock there is safe, but the lint rule can't tell. */
export const renderTime = () => Date.now();
