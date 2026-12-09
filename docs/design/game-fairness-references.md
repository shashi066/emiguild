# Game fairness references

References to revisit when designing an original EmiGuild game and its round verifier.

- **Pump.** A seeded shuffle chooses distinct pop positions across stages. [Game](https://stake.com/casino/games/pump) · [Outcome rules](https://stake.com/provably-fair/game-events#pump)
- **Tarot.** Three seeded draws select cards from difficulty-specific weighted tables. The card values combine into the round result. [Game](https://stake.com/casino/games/tarot) · [Outcome rules](https://stake.com/provably-fair/game-events#tarot)

The shared pattern to revisit is commit–reveal. Give the player a commitment to the round and its rules before play, then reveal the seed after the round so they can independently verify the result. [Stake's implementation](https://stake.com/provably-fair/implementation) · [Round calculator](https://stake.com/provably-fair/calculation)
