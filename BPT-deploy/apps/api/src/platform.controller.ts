import { BadRequestException, Body, Controller, Get, Headers, Ip, Inject, Param, Patch, Post, Query, UnauthorizedException } from "@nestjs/common";
import { PlatformService } from "./platform.service.js";

type Json = Record<string, unknown>;

@Controller()
export class PlatformController {
  constructor(@Inject(PlatformService) private readonly platform: PlatformService) {}

  private token(authorization?: string) {
    const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) throw new UnauthorizedException("Требуется токен устройства");
    return token;
  }

  private body(value: unknown): Json {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("Некорректное тело запроса");
    return value as Json;
  }

  // ---------- профессии, задания, названия команд ----------

  @Post("career/submissions")
  submitWork(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.submitWork(this.token(authorization), this.body(body));
  }

  @Post("career/submissions/:id/review")
  reviewWork(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.reviewWork(this.token(authorization), id, this.body(body));
  }

  @Post("professions")
  professions(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.professions(this.token(authorization), this.body(body ?? {}));
  }

  @Get("team-names")
  teamNames(@Headers("authorization") authorization?: string) {
    return this.platform.teamNames(this.token(authorization));
  }

  // ---------- городские тендеры и реестр служб ----------

  @Get("city-tenders")
  cityTenders(@Headers("authorization") authorization?: string) {
    return this.platform.cityTenders(this.token(authorization));
  }

  @Post("city-tenders/bids")
  submitTenderBid(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.submitTenderBid(this.token(authorization), this.body(body));
  }

  @Post("city-tenders/bids/:id/decide")
  decideTenderBid(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.decideTenderBid(this.token(authorization), id, this.body(body));
  }

  // ---------- наука ----------

  @Post("platform/science/patents")
  savePatent(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.saveEstatePatent(this.token(authorization), this.body(body));
  }

  @Get("platform/science")
  science(@Headers("authorization") authorization?: string) {
    return this.platform.science(this.token(authorization));
  }

  // ---------- службы ----------

  @Post("auth/login")
  accountLogin(@Body() body: unknown, @Ip() address: string) {
    return this.platform.loginAccount(this.body(body), address);
  }

  @Post("service/login")
  login(@Body() body: { code?: unknown }) {
    return this.platform.loginService(body?.code);
  }

  @Get("service/codes")
  codes(@Headers("authorization") authorization?: string) {
    return this.platform.serviceCodes(this.token(authorization));
  }

  @Post("service/codes/:role/rotate")
  rotate(@Headers("authorization") authorization: string | undefined, @Param("role") role: string, @Body() body?: { slot?: number }) {
    return this.platform.rotateServiceCode(this.token(authorization), role.toUpperCase(), body?.slot ?? 1);
  }

  // ---------- фаза 1: банк ----------

  @Get("bank/overview")
  bankOverview(@Headers("authorization") authorization?: string) {
    return this.platform.bankOverview(this.token(authorization));
  }

  @Post("bank/applications")
  bankApply(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.bankApply(this.token(authorization), this.body(body));
  }

  @Post("bank/applications/:id/decide")
  bankDecide(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.bankDecide(this.token(authorization), id, this.body(body));
  }

  @Patch("bank/settings")
  bankSettings(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.bankSettings(this.token(authorization), this.body(body));
  }

  @Get("bank/transactions")
  bankTransactions(@Headers("authorization") authorization?: string) {
    return this.platform.bankTransactions(this.token(authorization));
  }

  @Get("wallets")
  wallets(@Headers("authorization") authorization?: string, @Query("view") view?: string) {
    return this.platform.wallets(this.token(authorization), view === "summary");
  }

  @Post("wallets/transfers")
  sendFunds(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.sendFunds(this.token(authorization), this.body(body));
  }

  @Post("wallets/transfers/:id/reverse")
  cancelFunds(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.cancelFunds(this.token(authorization), id, this.body(body));
  }

  @Post("transfers")
  transfer(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.transfer(this.token(authorization), this.body(body));
  }

  @Post("transfers/:id/reverse")
  reverseTransfer(@Headers("authorization") authorization: string | undefined, @Param("id") id: string) {
    return this.platform.reverseTransfer(this.token(authorization), id);
  }

  // ---------- фаза 2: проекты и гранты ----------

  @Get("assignments/:kind")
  assignments(@Headers("authorization") authorization: string | undefined, @Param("kind") kind: string) {
    return this.platform.assignments(this.token(authorization), kind);
  }

  @Post("assignments")
  createAssignment(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.createAssignment(this.token(authorization), this.body(body));
  }

  @Post("assignments/:id")
  changeAssignment(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.changeAssignment(this.token(authorization), id, this.body(body));
  }

  @Get("projects")
  projects(@Headers("authorization") authorization?: string) {
    return this.platform.projects(this.token(authorization));
  }

  @Post("projects")
  createProject(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.createProject(this.token(authorization), this.body(body));
  }

  @Post("projects/:id/decide")
  decideProject(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.decideProject(this.token(authorization), id, this.body(body));
  }

  @Post("grants")
  grants(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.grants(this.token(authorization), this.body(body ?? {}));
  }

  // ---------- фаза 3: карьера ----------

  @Get("career/jobs")
  careerJobs(@Headers("authorization") authorization?: string) {
    return this.platform.careerJobs(this.token(authorization));
  }

  @Post("career/jobs")
  createCareerJob(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.createCareerJob(this.token(authorization), this.body(body));
  }

  @Post("career/jobs/:id/apply")
  applyCareerJob(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.applyCareerJob(this.token(authorization), id, this.body(body ?? {}));
  }

  @Post("career/applications/:id/decide")
  decideCareerApplication(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.decideCareerApplication(this.token(authorization), id, this.body(body));
  }

  @Post("career/offers")
  careerOffers(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.careerOffers(this.token(authorization), this.body(body ?? {}));
  }

  @Post("career/offers/:id/decide")
  decideOffer(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.decideOffer(this.token(authorization), id, this.body(body));
  }

  @Post("career/interviews")
  interviews(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.interviews(this.token(authorization), this.body(body ?? {}));
  }

  @Post("career/interviews/:id/decide")
  decideInterview(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.decideInterview(this.token(authorization), id, this.body(body));
  }

  // ---------- фаза 4: медиа и магазин ----------

  @Get("media")
  media(@Headers("authorization") authorization?: string) {
    return this.platform.media(this.token(authorization), {});
  }

  @Patch("media/prices")
  mediaPrices(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.mediaPrices(this.token(authorization), this.body(body));
  }

  @Post("media/requests")
  mediaRequest(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.mediaRequest(this.token(authorization), this.body(body));
  }

  @Patch("media/requests/:id")
  editPublication(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.editPublication(this.token(authorization), id, this.body(body));
  }

  @Post("media/requests/:id/refund")
  refundMedia(@Headers("authorization") authorization: string | undefined, @Param("id") id: string) {
    return this.platform.refundMedia(this.token(authorization), id);
  }

  @Post("media/requests/:id/decide")
  decideMedia(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.decideMedia(this.token(authorization), id, this.body(body));
  }

  @Get("shop")
  shop(@Headers("authorization") authorization?: string) {
    return this.platform.shop(this.token(authorization));
  }

  @Post("shop/products")
  shopProduct(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.shopProduct(this.token(authorization), this.body(body));
  }

  @Post("shop/products/:id/buy")
  shopBuy(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.shopBuy(this.token(authorization), id, this.body(body ?? {}));
  }

  // ---------- фаза 5: карта, инвестиции, проверки, прочее ----------

  @Get("estates")
  estates(@Headers("authorization") authorization?: string) {
    return this.platform.estates(this.token(authorization));
  }

  @Post("estates")
  estateAction(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.estateAction(this.token(authorization), this.body(body));
  }

  @Get("map")
  mapTiles(@Headers("authorization") authorization?: string, @Query("number") number?: string) {
    return this.platform.mapTiles(this.token(authorization), number);
  }

  @Post("map/seed")
  seedMap(@Headers("authorization") authorization?: string) {
    return this.platform.seedMap(this.token(authorization));
  }

  @Post("map/placements")
  placementApply(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.placementApply(this.token(authorization), this.body(body));
  }

  @Post("map/placements/:id/decide")
  decidePlacement(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.decidePlacement(this.token(authorization), id, this.body(body));
  }

  @Post("corporations")
  corporations(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.corporations(this.token(authorization), this.body(body ?? {}));
  }

  @Post("investments")
  invest(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.invest(this.token(authorization), this.body(body));
  }

  @Get("investor-accounts")
  accounts(@Headers("authorization") authorization?: string) {
    return this.platform.investorAccounts(this.token(authorization));
  }

  @Get("portfolio")
  portfolio(@Headers("authorization") authorization?: string) {
    return this.platform.portfolio(this.token(authorization));
  }

  @Post("inspections")
  inspections(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.inspections(this.token(authorization), this.body(body ?? {}));
  }

  @Post("appeals")
  appeals(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.appeals(this.token(authorization), this.body(body ?? {}));
  }

  @Post("appeals/:id/decide")
  decideAppeal(@Headers("authorization") authorization: string | undefined, @Param("id") id: string, @Body() body: unknown) {
    return this.platform.decideAppeal(this.token(authorization), id, this.body(body));
  }

  @Post("achievements")
  achievements(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.achievements(this.token(authorization), this.body(body ?? {}));
  }

  @Get("notifications")
  notifications(@Headers("authorization") authorization?: string) {
    return this.platform.notifications(this.token(authorization));
  }

  @Post("notifications/read")
  markNotificationsRead(@Headers("authorization") authorization?: string) {
    return this.platform.markNotificationsRead(this.token(authorization));
  }

  @Post("admin/delegation")
  delegate(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.switchService(this.token(authorization), this.body(body));
  }
  @Post("admin/delegation/return")
  returnFromService(@Headers("authorization") authorization?: string) {
    return this.platform.returnFromService(this.token(authorization));
  }
  @Get("admin/delegation/audit")
  delegationAudit(@Headers("authorization") authorization?: string) {
    return this.platform.delegationAudit(this.token(authorization));
  }

  @Post("platform/reset")
  reset(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.reset(this.token(authorization), this.body(body));
  }

  @Get("platform/settings")
  settings(@Headers("authorization") authorization?: string) {
    return this.platform.settings(this.token(authorization));
  }

  @Patch("platform/settings")
  updateSettings(@Headers("authorization") authorization: string | undefined, @Body() body: unknown) {
    return this.platform.updateSettings(this.token(authorization), this.body(body));
  }
}
