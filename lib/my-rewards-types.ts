export type MyRewardTicket = {
  id: string;
  title: string;
  source: 'Tower' | 'Guess 36' | 'Balloon Pump' | 'Artifacts';
  status: 'UNUSED' | 'REDEEMED' | 'EXPIRED';
  claimedAt: string;
  expiresAt: string;
  redeemedAt: string | null;
};

export type MyRewardsResponse = {
  userId: string;
  serverNow: string;
  tickets: MyRewardTicket[];
  nextCursor: string | null;
  settlementFailed: boolean;
};
