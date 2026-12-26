/** Sorts text the same way on the server and in every browser. `localeCompare`
 *  follows the device's language: in Swedish, for example, "Å" comes after "Z", so
 *  the list the browser made didn't match the server's HTML. */
export const compareText = new Intl.Collator("en").compare;
