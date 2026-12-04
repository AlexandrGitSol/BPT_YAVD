export const actions = `
startCycle endCycle setUserProfession addUser deleteUser registerCityProject toggleProjectStage
submitProjectForReview reviewCityProject applyTender submitTenderSolution approveTender submitOffer
handleOffer toggleOfferTask submitOfferCompletion reviewOfferCompletion takeJob submitJob
requestInterview reviewInterview updateShopItemPrice adminAddShopItem deleteShopItem buyBuilding
buyProduct placeBuildingOnTile requestBuildingMove reviewBuildingMoveApplication playerBankTransfer
requestLoan approveLoan closeLoan setBankRate performBankTransfer cancelTransaction submitMediaRequest
saveMediaEdit approveMedia saveMediaPrice investInTarget doPlayerTransfer payGrant issueFine inspectProject
approveJob submitScienceApplication registerPatent reviewScienceApplication deletePatent sendAdminBroadcast
resolveMayorAppeal fundFromInvestorPool requestBuildingPlacement reviewPlacementApplication
createExchangeListing closeExchangeListing buyExchangeListing rentExchangeListing sellBuildingToCity
modernizeBuilding submitMayorAppeal saveSettings
`.trim().split(/\s+/);

export const navigation = {
  applyTender:'tenders', submitTenderSolution:'tenders',
  submitOffer:'career', handleOffer:'career', toggleOfferTask:'career',
  submitOfferCompletion:'career', reviewOfferCompletion:'career',
  requestLoan:'bank', submitMediaRequest:'media', doPlayerTransfer:'transfers',
};

// Shared by the browser and the server. Validate only the submitted form.
export function invalidNumber(name,args,fields) {
  const ids = {
    playerBankTransfer:['playerBankAmount'], performBankTransfer:['bankTransferAmount'],
    doPlayerTransfer:['transferAmount'], requestLoan:['loanAmount','loanTerm'],
    setBankRate:['newRate'], issueFine:['fineAmount'], fundFromInvestorPool:['fundAmount'],
    registerPatent:['patentBuffPct'],
    submitOffer:['offerSalary'], createExchangeListing:['exchangePrice'],
    registerCityProject:['cityProjectGrant','cityProjectReward'],
    updateShopItemPrice:['shop-'+args[0]+'-price-'+args[1]],
    adminAddShopItem:[args[0]==='building'?'shopBuildingPrice':'shopProductPrice'],
    saveMediaPrice:['mediaPrice-'+args[0]], rentExchangeListing:['exchangeRentCycles'],
    saveSettings:['setJuniorReward','setMiddleReward','setSeniorReward','setInvestorAllowance']
  }[name] || [];
  for (const id of ids) {
    const raw = fields[id]?.value.trim() || '';
    const integer = ['transferAmount','loanAmount','loanTerm','newRate','exchangeRentCycles'].includes(id);
    const zeroAllowed = ['saveSettings','saveMediaPrice','registerCityProject'].includes(name);
    const format = integer ? /^\d+$/ : /^\d+(?:\.\d{1,2})?$/;
    if (!format.test(raw) || (!zeroAllowed && Number(raw)===0) || Number(raw)>Number.MAX_SAFE_INTEGER/100) {
      if (id==='patentBuffPct') return {id,message:'Укажите процент от 0,01 до 1000.'};
      return {id,message:integer ? 'Введите положительное целое число без сокращений.' :
        'Введите '+(zeroAllowed?'неотрицательную':'положительную')+' сумму, до двух знаков после запятой.'};
    }
  }
}

export function authorize(name, args, fields, view) {
  const u = state.user;
  if (navigation[name] && !getNav().some(item => item.id === navigation[name])) return false;
  switch (name) {
    case 'endCycle':
      args.length = 0;
      return u.role === 'superadmin';
    case 'buyBuilding':
    case 'buyProduct':
      return ['player','finance'].includes(u.role);
    case 'approveTender':
      return ['superadmin','service','citybuild_admin','administration_admin'].includes(u.role);
    case 'submitTenderSolution': {
      const t = DB.tenders[args[0]];
      return t?.status === 'taken' && t.assignedCorpId === (u.corpId || u.id);
    }
    case 'doPlayerTransfer':
      return fields.fromAccount?.value !== 'SYS' && (u.role === 'superadmin' ||
        fields.fromAccount?.value === u.id ||
        (u.role === 'finance' && u.corpId && fields.fromAccount?.value === u.corpId) ||
        (u.role === 'career_admin' && fields.fromAccount?.value === u.serviceId));
    case 'requestLoan':
      return DB.settings.loanTerms.includes(Number(fields.loanTerm?.value));
    case 'addUser':
      return /^[\p{L}\p{N}_-]{1,60}$/u.test(fields.newUserId?.value?.trim() || '') &&
        !!document.getElementById('newUserRole').value &&
        Object.hasOwn(ROLE_RU, fields.newUserRole.value) &&
        (!fields.newUserCorp?.value || Object.hasOwn(DB.corporations, fields.newUserCorp.value));
    case 'placeBuildingOnTile': {
      const {buildingId, inventoryOwnerId} = view.mapAction || {};
      if (!getAvailableBuildingsForPlacement(u).some(({building, holderId}) =>
        building.id === buildingId && holderId === inventoryOwnerId)) return false;
      state.mapAction = {mode:'placeSelected', buildingId, inventoryOwnerId};
      return true;
    }
    case 'requestBuildingMove': {
      const b = findBuildingById(args[0]);
      return ['player','finance','superadmin'].includes(u.role) && !!b &&
        !(b.rentedToAccountId && Number(b.rentalUntilCycle) >= DB.cycles.current+1);
    }
    default:
      return true;
  }
}

