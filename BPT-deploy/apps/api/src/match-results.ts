export type ResultTeam = { id: string; name: string; balance: number; assetsCount: number; unpaidFines: number; violations: number };
export type ValuedHolding = { teamId: string; purchaseTotal: number };
export type TeamDebt = { teamId: string; amount: number };

export function calculateMatchResults(teams: ResultTeam[], buildings: ValuedHolding[], debts: TeamDebt[]) {
  const results = teams.map((team) => {
    const teamBuildings = buildings.filter((item) => item.teamId === team.id);
    const buildingPoints = teamBuildings.reduce((sum, item) => sum + item.purchaseTotal, 0);
    const debt = debts.filter((item) => item.teamId === team.id).reduce((sum, item) => sum + item.amount, 0);
    const debtDeduction = debt;
    return {
      teamId: team.id, name: team.name, balance: team.balance, assetsCount: team.assetsCount,
      stockUnits: 0, buildingPoints, resourcePoints: 0, debt, debtDeduction,
      unpaidFines: team.unpaidFines, violations: team.violations,
      score: buildingPoints - debtDeduction - team.unpaidFines,
    };
  }).sort((left, right) => right.score - left.score || left.debt - right.debt || right.assetsCount - left.assetsCount || left.violations - right.violations || left.name.localeCompare(right.name, "ru") || left.teamId.localeCompare(right.teamId));

  return results.map((team, index) => ({
    ...team,
    rank: index > 0 && team.score === results[index - 1].score && team.debt === results[index - 1].debt && team.assetsCount === results[index - 1].assetsCount && team.violations === results[index - 1].violations
      ? results.findIndex((item) => item.score === team.score && item.debt === team.debt && item.assetsCount === team.assetsCount && item.violations === team.violations) + 1 : index + 1,
    isWinner: team.score === results[0]?.score && team.debt === results[0]?.debt && team.assetsCount === results[0]?.assetsCount && team.violations === results[0]?.violations,
  }));
}
