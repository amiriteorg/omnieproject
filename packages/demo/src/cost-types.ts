// The stand-in Connect gives a cost line without a number a cost type of its own (connect.ts), and the demo
// maps it to that line, so its actuals count once. A real source's mapping is the organization's to set up.
export const uncodedCostType = (index: number) => `X${index + 1}`;
