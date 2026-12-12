import { fourPx } from "../src/carriers/4px/index.js";
import { acsCourier } from "../src/carriers/acs_courier/index.js";
import { airmee } from "../src/carriers/airmee/index.js";
import { amazonCarrier } from "../src/carriers/amazon/index.js";
import { amazonShipping } from "../src/carriers/amazon_shipping/index.js";
import { ampere } from "../src/carriers/ampere/index.js";
import { anPost } from "../src/carriers/an_post/index.js";
import { appleExpress } from "../src/carriers/apple_express/index.js";
import { aramex } from "../src/carriers/aramex/index.js";
import { betterTrucks } from "../src/carriers/better_trucks/index.js";
import { boxNow } from "../src/carriers/box_now/index.js";
import { bpost } from "../src/carriers/bpost/index.js";
import { brt } from "../src/carriers/brt/index.js";
import { budbee } from "../src/carriers/budbee/index.js";
import { cainiao } from "../src/carriers/cainiao/index.js";
import { canadapost } from "../src/carriers/canadapost/index.js";
import { canpar } from "../src/carriers/canpar/index.js";
import { cargus } from "../src/carriers/cargus/index.js";
import { cdl } from "../src/carriers/cdl/index.js";
import { ceskaPosta } from "../src/carriers/ceska_posta/index.js";
import { colisPrive } from "../src/carriers/colis_prive/index.js";
import { colisweb } from "../src/carriers/colisweb/index.js";
import { correos } from "../src/carriers/correos/index.js";
import { ctt } from "../src/carriers/ctt/index.js";
import { dao } from "../src/carriers/dao/index.js";
import { delhivery } from "../src/carriers/delhivery/index.js";
import { dhlDeutschePost } from "../src/carriers/dhl_deutsche_post/index.js";
import { dpd } from "../src/carriers/dpd/index.js";
import { dragonfly } from "../src/carriers/dragonfly/index.js";
import { dynalogic } from "../src/carriers/dynalogic/index.js";
import { earlyBird } from "../src/carriers/early_bird/index.js";
import { econt } from "../src/carriers/econt/index.js";
import { ecoscooting } from "../src/carriers/ecoscooting/index.js";
import { eltaCourier } from "../src/carriers/elta_courier/index.js";
import { evri } from "../src/carriers/evri/index.js";
import { fanCourier } from "../src/carriers/fan_courier/index.js";
import { fedex } from "../src/carriers/fedex/index.js";
import { genikiTaxydromiki } from "../src/carriers/geniki_taxydromiki/index.js";
import { gls } from "../src/carriers/gls/index.js";
import { gobolt } from "../src/carriers/gobolt/index.js";
import { gofo } from "../src/carriers/gofo/index.js";
import { helthjem } from "../src/carriers/helthjem/index.js";
import { hermes } from "../src/carriers/hermes/index.js";
import { hrvatskaPosta } from "../src/carriers/hrvatska_posta/index.js";
import { icsCourier } from "../src/carriers/ics_courier/index.js";
import { inpost } from "../src/carriers/inpost/index.js";
import { laposte } from "../src/carriers/la_poste/index.js";
import { magyarPosta } from "../src/carriers/magyar_posta/index.js";
import { matkahuolto } from "../src/carriers/matkahuolto/index.js";
import { mondialRelay } from "../src/carriers/mondial_relay/index.js";
import { novaPost } from "../src/carriers/nova_post/index.js";
import { nzPost } from "../src/carriers/nz_post/index.js";
import { oesterreichischePost } from "../src/carriers/oesterreichische_post/index.js";
import { ontrac } from "../src/carriers/ontrac/index.js";
import { orlenPaczka } from "../src/carriers/orlen_paczka/index.js";
import { paack } from "../src/carriers/paack/index.js";
import { packeta } from "../src/carriers/packeta/index.js";
import { parcelScraper } from "../src/carriers/parcel_scraper/index.js";
import { parcelsApp } from "../src/carriers/parcelsapp/index.js";
import { pdnExpress } from "../src/carriers/pdn_express/index.js";
import { planzer } from "../src/carriers/planzer/index.js";
import { pocztaPolska } from "../src/carriers/poczta_polska/index.js";
import { postaSlovenije } from "../src/carriers/posta_slovenije/index.js";
import { postaSrbije } from "../src/carriers/posta_srbije/index.js";
import { posteItaliane } from "../src/carriers/poste_italiane/index.js";
import { postenBring } from "../src/carriers/posten_bring/index.js";
import { posti } from "../src/carriers/posti/index.js";
import { postnl } from "../src/carriers/postnl/index.js";
import { postnord } from "../src/carriers/postnord/index.js";
import { pplCz } from "../src/carriers/ppl_cz/index.js";
import { purolator } from "../src/carriers/purolator/index.js";
import { quickpac } from "../src/carriers/quickpac/index.js";
import { sameday } from "../src/carriers/sameday/index.js";
import { seur } from "../src/carriers/seur/index.js";
import { seventeenTrack } from "../src/carriers/seventeen_track/index.js";
import { shopeeXpress } from "../src/carriers/shopee_xpress/index.js";
import { slovakParcelService } from "../src/carriers/slovak_parcel_service/index.js";
import { slovenskaPosta } from "../src/carriers/slovenska_posta/index.js";
import { speeDee } from "../src/carriers/speedee/index.js";
import { speedx } from "../src/carriers/speedx/index.js";
import { straightship } from "../src/carriers/straightship/index.js";
import { sunyou } from "../src/carriers/sunyou/index.js";
import { swissPost } from "../src/carriers/swiss_post/index.js";
import { tipsa } from "../src/carriers/tipsa/index.js";
import { trunkrs } from "../src/carriers/trunkrs/index.js";
import { ukrposhta } from "../src/carriers/ukrposhta/index.js";
import { uniuni } from "../src/carriers/uniuni/index.js";
import { universalLookup } from "../src/carriers/universal_lookup/index.js";
import { ups } from "../src/carriers/ups/index.js";
import { usps } from "../src/carriers/usps/index.js";
import { vintedGo } from "../src/carriers/vinted_go/index.js";
import m4px from "../src/carriers/4px/open-parcels-provider.json" with { type: "json" };
import mAcsCourier from "../src/carriers/acs_courier/open-parcels-provider.json" with { type: "json" };
import mAirmee from "../src/carriers/airmee/open-parcels-provider.json" with { type: "json" };
import mAmazon from "../src/carriers/amazon/open-parcels-provider.json" with { type: "json" };
import mAmazonShipping from "../src/carriers/amazon_shipping/open-parcels-provider.json" with { type: "json" };
import mAmpere from "../src/carriers/ampere/open-parcels-provider.json" with { type: "json" };
import mAnPost from "../src/carriers/an_post/open-parcels-provider.json" with { type: "json" };
import mAppleExpress from "../src/carriers/apple_express/open-parcels-provider.json" with { type: "json" };
import mAramex from "../src/carriers/aramex/open-parcels-provider.json" with { type: "json" };
import mBetterTrucks from "../src/carriers/better_trucks/open-parcels-provider.json" with { type: "json" };
import mBoxNow from "../src/carriers/box_now/open-parcels-provider.json" with { type: "json" };
import mBpost from "../src/carriers/bpost/open-parcels-provider.json" with { type: "json" };
import mBrt from "../src/carriers/brt/open-parcels-provider.json" with { type: "json" };
import mBudbee from "../src/carriers/budbee/open-parcels-provider.json" with { type: "json" };
import mCainiao from "../src/carriers/cainiao/open-parcels-provider.json" with { type: "json" };
import mCanadapost from "../src/carriers/canadapost/open-parcels-provider.json" with { type: "json" };
import mCanpar from "../src/carriers/canpar/open-parcels-provider.json" with { type: "json" };
import mCargus from "../src/carriers/cargus/open-parcels-provider.json" with { type: "json" };
import mCdl from "../src/carriers/cdl/open-parcels-provider.json" with { type: "json" };
import mCeskaPosta from "../src/carriers/ceska_posta/open-parcels-provider.json" with { type: "json" };
import mColisPrive from "../src/carriers/colis_prive/open-parcels-provider.json" with { type: "json" };
import mColisweb from "../src/carriers/colisweb/open-parcels-provider.json" with { type: "json" };
import mCorreos from "../src/carriers/correos/open-parcels-provider.json" with { type: "json" };
import mCtt from "../src/carriers/ctt/open-parcels-provider.json" with { type: "json" };
import mDao from "../src/carriers/dao/open-parcels-provider.json" with { type: "json" };
import mDelhivery from "../src/carriers/delhivery/open-parcels-provider.json" with { type: "json" };
import mDhlDeutschePost from "../src/carriers/dhl_deutsche_post/open-parcels-provider.json" with { type: "json" };
import mDpd from "../src/carriers/dpd/open-parcels-provider.json" with { type: "json" };
import mDragonfly from "../src/carriers/dragonfly/open-parcels-provider.json" with { type: "json" };
import mDynalogic from "../src/carriers/dynalogic/open-parcels-provider.json" with { type: "json" };
import mEarlyBird from "../src/carriers/early_bird/open-parcels-provider.json" with { type: "json" };
import mEcont from "../src/carriers/econt/open-parcels-provider.json" with { type: "json" };
import mEcoscooting from "../src/carriers/ecoscooting/open-parcels-provider.json" with { type: "json" };
import mEltaCourier from "../src/carriers/elta_courier/open-parcels-provider.json" with { type: "json" };
import mEvri from "../src/carriers/evri/open-parcels-provider.json" with { type: "json" };
import mFanCourier from "../src/carriers/fan_courier/open-parcels-provider.json" with { type: "json" };
import mFedex from "../src/carriers/fedex/open-parcels-provider.json" with { type: "json" };
import mGenikiTaxydromiki from "../src/carriers/geniki_taxydromiki/open-parcels-provider.json" with { type: "json" };
import mGls from "../src/carriers/gls/open-parcels-provider.json" with { type: "json" };
import mGobolt from "../src/carriers/gobolt/open-parcels-provider.json" with { type: "json" };
import mGofo from "../src/carriers/gofo/open-parcels-provider.json" with { type: "json" };
import mHelthjem from "../src/carriers/helthjem/open-parcels-provider.json" with { type: "json" };
import mHermes from "../src/carriers/hermes/open-parcels-provider.json" with { type: "json" };
import mHrvatskaPosta from "../src/carriers/hrvatska_posta/open-parcels-provider.json" with { type: "json" };
import mIcsCourier from "../src/carriers/ics_courier/open-parcels-provider.json" with { type: "json" };
import mInpost from "../src/carriers/inpost/open-parcels-provider.json" with { type: "json" };
import mLaPoste from "../src/carriers/la_poste/open-parcels-provider.json" with { type: "json" };
import mMagyarPosta from "../src/carriers/magyar_posta/open-parcels-provider.json" with { type: "json" };
import mMatkahuolto from "../src/carriers/matkahuolto/open-parcels-provider.json" with { type: "json" };
import mMondialRelay from "../src/carriers/mondial_relay/open-parcels-provider.json" with { type: "json" };
import mNovaPost from "../src/carriers/nova_post/open-parcels-provider.json" with { type: "json" };
import mNzPost from "../src/carriers/nz_post/open-parcels-provider.json" with { type: "json" };
import mOesterreichischePost from "../src/carriers/oesterreichische_post/open-parcels-provider.json" with { type: "json" };
import mOntrac from "../src/carriers/ontrac/open-parcels-provider.json" with { type: "json" };
import mOrlenPaczka from "../src/carriers/orlen_paczka/open-parcels-provider.json" with { type: "json" };
import mPaack from "../src/carriers/paack/open-parcels-provider.json" with { type: "json" };
import mPacketa from "../src/carriers/packeta/open-parcels-provider.json" with { type: "json" };
import mParcelScraper from "../src/carriers/parcel_scraper/open-parcels-provider.json" with { type: "json" };
import mParcelsApp from "../src/carriers/parcelsapp/open-parcels-provider.json" with { type: "json" };
import mPdnExpress from "../src/carriers/pdn_express/open-parcels-provider.json" with { type: "json" };
import mPlanzer from "../src/carriers/planzer/open-parcels-provider.json" with { type: "json" };
import mPocztaPolska from "../src/carriers/poczta_polska/open-parcels-provider.json" with { type: "json" };
import mPostaSlovenije from "../src/carriers/posta_slovenije/open-parcels-provider.json" with { type: "json" };
import mPostaSrbije from "../src/carriers/posta_srbije/open-parcels-provider.json" with { type: "json" };
import mPosteItaliane from "../src/carriers/poste_italiane/open-parcels-provider.json" with { type: "json" };
import mPostenBring from "../src/carriers/posten_bring/open-parcels-provider.json" with { type: "json" };
import mPosti from "../src/carriers/posti/open-parcels-provider.json" with { type: "json" };
import mPostnl from "../src/carriers/postnl/open-parcels-provider.json" with { type: "json" };
import mPostnord from "../src/carriers/postnord/open-parcels-provider.json" with { type: "json" };
import mPplCz from "../src/carriers/ppl_cz/open-parcels-provider.json" with { type: "json" };
import mPurolator from "../src/carriers/purolator/open-parcels-provider.json" with { type: "json" };
import mQuickpac from "../src/carriers/quickpac/open-parcels-provider.json" with { type: "json" };
import mSameday from "../src/carriers/sameday/open-parcels-provider.json" with { type: "json" };
import mSeur from "../src/carriers/seur/open-parcels-provider.json" with { type: "json" };
import mSeventeenTrack from "../src/carriers/seventeen_track/open-parcels-provider.json" with { type: "json" };
import mShopeeXpress from "../src/carriers/shopee_xpress/open-parcels-provider.json" with { type: "json" };
import mSlovakParcelService from "../src/carriers/slovak_parcel_service/open-parcels-provider.json" with { type: "json" };
import mSlovenskaPosta from "../src/carriers/slovenska_posta/open-parcels-provider.json" with { type: "json" };
import mSpeedee from "../src/carriers/speedee/open-parcels-provider.json" with { type: "json" };
import mSpeedx from "../src/carriers/speedx/open-parcels-provider.json" with { type: "json" };
import mStraightship from "../src/carriers/straightship/open-parcels-provider.json" with { type: "json" };
import mSunyou from "../src/carriers/sunyou/open-parcels-provider.json" with { type: "json" };
import mSwissPost from "../src/carriers/swiss_post/open-parcels-provider.json" with { type: "json" };
import mTipsa from "../src/carriers/tipsa/open-parcels-provider.json" with { type: "json" };
import mTrunkrs from "../src/carriers/trunkrs/open-parcels-provider.json" with { type: "json" };
import mUkrposhta from "../src/carriers/ukrposhta/open-parcels-provider.json" with { type: "json" };
import mUniuni from "../src/carriers/uniuni/open-parcels-provider.json" with { type: "json" };
import mUniversalLookup from "../src/carriers/universal_lookup/open-parcels-provider.json" with { type: "json" };
import mUps from "../src/carriers/ups/open-parcels-provider.json" with { type: "json" };
import mUsps from "../src/carriers/usps/open-parcels-provider.json" with { type: "json" };
import mVintedGo from "../src/carriers/vinted_go/open-parcels-provider.json" with { type: "json" };
import { parseManifest } from "../src/provider/manifest.js";
import type { CarrierProvider } from "../src/provider/api.js";
import { register, type RegisteredProvider } from "../src/engine/registry.js";

/** Registers an official carrier from its sources with the manifest in its folder. */
function official<Config, Secret>(
  code: CarrierProvider<Config, Secret>,
  manifest: unknown,
  folder: string,
): RegisteredProvider {
  return register(code, parseManifest(manifest, `carriers/${folder}`));
}

/**
 * The official code providers from their sources, for the tests only: `npm run providers` lays the
 * pinned release's sources out in `src/carriers/`, but the server runs them only as verified
 * installs of their bundles (decision record 0006). `official-bundles.test.ts` checks that every
 * bundle describes itself as its sources do.
 */
export const CODE_CARRIERS: readonly RegisteredProvider[] = [
  official(acsCourier, mAcsCourier, "acs_courier"),
  official(airmee, mAirmee, "airmee"),
  official(amazonCarrier(), mAmazon, "amazon"),
  official(amazonShipping, mAmazonShipping, "amazon_shipping"),
  official(ampere, mAmpere, "ampere"),
  official(anPost, mAnPost, "an_post"),
  official(appleExpress, mAppleExpress, "apple_express"),
  official(aramex, mAramex, "aramex"),
  official(betterTrucks, mBetterTrucks, "better_trucks"),
  official(boxNow, mBoxNow, "box_now"),
  official(bpost, mBpost, "bpost"),
  official(brt, mBrt, "brt"),
  official(budbee, mBudbee, "budbee"),
  official(cainiao, mCainiao, "cainiao"),
  official(canadapost, mCanadapost, "canadapost"),
  official(canpar, mCanpar, "canpar"),
  official(cargus, mCargus, "cargus"),
  official(cdl, mCdl, "cdl"),
  official(ceskaPosta, mCeskaPosta, "ceska_posta"),
  official(colisPrive, mColisPrive, "colis_prive"),
  official(colisweb, mColisweb, "colisweb"),
  official(correos, mCorreos, "correos"),
  official(ctt, mCtt, "ctt"),
  official(dao, mDao, "dao"),
  official(delhivery, mDelhivery, "delhivery"),
  official(dhlDeutschePost, mDhlDeutschePost, "dhl_deutsche_post"),
  official(dpd, mDpd, "dpd"),
  official(dragonfly, mDragonfly, "dragonfly"),
  official(dynalogic, mDynalogic, "dynalogic"),
  official(earlyBird, mEarlyBird, "early_bird"),
  official(econt, mEcont, "econt"),
  official(ecoscooting, mEcoscooting, "ecoscooting"),
  official(eltaCourier, mEltaCourier, "elta_courier"),
  official(evri, mEvri, "evri"),
  official(fanCourier, mFanCourier, "fan_courier"),
  official(fedex, mFedex, "fedex"),
  official(fourPx, m4px, "4px"),
  official(genikiTaxydromiki, mGenikiTaxydromiki, "geniki_taxydromiki"),
  official(gls, mGls, "gls"),
  official(gobolt, mGobolt, "gobolt"),
  official(gofo, mGofo, "gofo"),
  official(helthjem, mHelthjem, "helthjem"),
  official(hermes, mHermes, "hermes"),
  official(hrvatskaPosta, mHrvatskaPosta, "hrvatska_posta"),
  official(icsCourier, mIcsCourier, "ics_courier"),
  official(inpost, mInpost, "inpost"),
  official(laposte, mLaPoste, "la_poste"),
  official(magyarPosta, mMagyarPosta, "magyar_posta"),
  official(matkahuolto, mMatkahuolto, "matkahuolto"),
  official(mondialRelay, mMondialRelay, "mondial_relay"),
  official(novaPost, mNovaPost, "nova_post"),
  official(nzPost, mNzPost, "nz_post"),
  official(oesterreichischePost, mOesterreichischePost, "oesterreichische_post"),
  official(ontrac, mOntrac, "ontrac"),
  official(orlenPaczka, mOrlenPaczka, "orlen_paczka"),
  official(paack, mPaack, "paack"),
  official(packeta, mPacketa, "packeta"),
  official(parcelScraper, mParcelScraper, "parcel_scraper"),
  official(parcelsApp, mParcelsApp, "parcelsapp"),
  official(pdnExpress, mPdnExpress, "pdn_express"),
  official(planzer, mPlanzer, "planzer"),
  official(pocztaPolska, mPocztaPolska, "poczta_polska"),
  official(postaSlovenije, mPostaSlovenije, "posta_slovenije"),
  official(postaSrbije, mPostaSrbije, "posta_srbije"),
  official(posteItaliane, mPosteItaliane, "poste_italiane"),
  official(postenBring, mPostenBring, "posten_bring"),
  official(posti, mPosti, "posti"),
  official(postnl, mPostnl, "postnl"),
  official(postnord, mPostnord, "postnord"),
  official(pplCz, mPplCz, "ppl_cz"),
  official(purolator, mPurolator, "purolator"),
  official(quickpac, mQuickpac, "quickpac"),
  official(sameday, mSameday, "sameday"),
  official(seventeenTrack, mSeventeenTrack, "seventeen_track"),
  official(seur, mSeur, "seur"),
  official(shopeeXpress, mShopeeXpress, "shopee_xpress"),
  official(slovakParcelService, mSlovakParcelService, "slovak_parcel_service"),
  official(slovenskaPosta, mSlovenskaPosta, "slovenska_posta"),
  official(speeDee, mSpeedee, "speedee"),
  official(speedx, mSpeedx, "speedx"),
  official(straightship, mStraightship, "straightship"),
  official(sunyou, mSunyou, "sunyou"),
  official(swissPost, mSwissPost, "swiss_post"),
  official(tipsa, mTipsa, "tipsa"),
  official(trunkrs, mTrunkrs, "trunkrs"),
  official(ukrposhta, mUkrposhta, "ukrposhta"),
  official(uniuni, mUniuni, "uniuni"),
  official(universalLookup, mUniversalLookup, "universal_lookup"),
  official(ups, mUps, "ups"),
  official(usps, mUsps, "usps"),
  official(vintedGo, mVintedGo, "vinted_go"),
];
