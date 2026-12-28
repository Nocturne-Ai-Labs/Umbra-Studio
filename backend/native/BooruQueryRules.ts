export type BooruQueryRules = {
  booruQuerySource(pointer: number, length: number): number;
  booruPagination(limit: number, supplied: number, value: number): number;
  booruAutocomplete(source: number, units: number): number;
};
