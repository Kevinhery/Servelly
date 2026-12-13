/**
 * Icônes de l'appli : Font Awesome Free (demande de Nygma, 6 décembre 2026).
 * Dessins SVG embarqués dans le paquet (aucun téléchargement : hors ligne).
 * Licence : icônes CC BY 4.0, code MIT — voir docs/ARCHITECTURE.md.
 * Chaque icône garde l'interface simple de l'appli : `size`, `className`.
 */
import { config, type IconDefinition } from '@fortawesome/fontawesome-svg-core';
import '@fortawesome/fontawesome-svg-core/styles.css';
import {
  faBell as faBellRegular,
  faClock,
  faCreditCard,
  faMoon,
  faSun,
} from '@fortawesome/free-regular-svg-icons';
import {
  faArrowRight,
  faBagShopping,
  faBan,
  faBasketShopping,
  faBed,
  faBeerMugEmpty,
  faBell,
  faBellConcierge,
  faBookOpen,
  faBowlFood,
  faBox,
  faBoxesStacked,
  faBurger,
  faCakeCandles,
  faChampagneGlasses,
  faCalculator,
  faChartColumn,
  faChartLine,
  faClipboardList,
  faDrumstickBite,
  faFire,
  faFish,
  faGear,
  faHandHoldingDollar,
  faHouse,
  faIceCream,
  faKitchenSet,
  faLeaf,
  faListCheck,
  faLock,
  faMagnifyingGlass,
  faMartiniGlassCitrus,
  faMobileScreen,
  faMoneyBill,
  faMugHot,
  faPenToSquare,
  faPercent,
  faPizzaSlice,
  faPlateWheat,
  faPlus,
  faPrint,
  faReceipt,
  faShieldHalved,
  faStopwatch,
  faTableCellsLarge,
  faTrophy,
  faUserGear,
  faUsers,
  faUtensils,
  faVault,
  faWallet,
  faComments,
  faPaperPlane,
  faPaperclip,
  faWandMagicSparkles,
  faWineGlass,
  faCheck,
  faQrcode,
  faTv,
  faXmark,
  faBroom,
  faCalendarDays,
  faDoorOpen,
  faIdCard,
  faChevronLeft,
  faChevronRight,
  faBuilding,
  faCopy,
  faRightFromBracket,
  faDesktop,
  faImage,
  faImages,
  faCamera,
  faUser,
  faEnvelope,
  faEye,
  faEyeSlash,
  faMartiniGlass,
  faStore,
  faLocationDot,
  faPhone,
  faDownload,
  faUserPlus,
  faKey,
  faUserSlash,
  faCloudArrowUp,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import type { CSSProperties } from 'react';

// La feuille de style est importée ci-dessus depuis le paquet : pas d'injection
config.autoAddCss = false;

export interface IconProps {
  size?: number;
  className?: string;
  style?: CSSProperties;
  'aria-hidden'?: boolean | 'true' | 'false';
}
export type IconType = (props: IconProps) => React.JSX.Element;

function fa(icon: IconDefinition): IconType {
  const Icon = ({ size = 24, className, style }: IconProps) => (
    <FontAwesomeIcon
      icon={icon}
      fixedWidth
      aria-hidden="true"
      className={className}
      // Rendu compact (demande de Nygma) : 15 % sous la taille demandée
      style={{ fontSize: size * 0.72, width: size * 0.85, height: size * 0.85, ...style }}
    />
  );
  Icon.displayName = icon.iconName;
  return Icon;
}

// Noms gardés depuis la première version de l'interface (repères dans le code)
export const ArrowRight = fa(faArrowRight);
export const Ban = fa(faBan);
export const Banknote = fa(faMoneyBill);
export const BarChart3 = fa(faChartColumn);
export const BedDouble = fa(faBed);
export const Beef = fa(faFire);
export const Beer = fa(faBeerMugEmpty);
export const Bell = fa(faBellRegular);
export const BellRing = fa(faBell);
export const BookOpen = fa(faBookOpen);
export const Boxes = fa(faBoxesStacked);
export const CakeSlice = fa(faCakeCandles);
export const Calculator = fa(faCalculator);
export const ChartSpline = fa(faChartLine);
export const ChefHat = fa(faKitchenSet);
export const ClipboardList = fa(faClipboardList);
export const Clock = fa(faClock);
export const Coffee = fa(faMugHot);
export const ConciergeBell = fa(faBellConcierge);
export const CreditCard = fa(faCreditCard);
export const CupSoda = fa(faChampagneGlasses);
export const Drumstick = fa(faDrumstickBite);
export const Fish = fa(faFish);
export const Flame = fa(faFire);
export const HandCoins = fa(faHandHoldingDollar);
export const House = fa(faHouse);
export const IceCreamCone = fa(faIceCream);
export const LayoutGrid = fa(faTableCellsLarge);
export const ListChecks = fa(faListCheck);
export const Lock = fa(faLock);
export const Martini = fa(faMartiniGlassCitrus);
export const Moon = fa(faMoon);
export const NotebookPen = fa(faPenToSquare);
export const Package = fa(faBox);
export const Percent = fa(faPercent);
export const Pizza = fa(faPizzaSlice);
export const Plus = fa(faPlus);
export const Printer = fa(faPrint);
export const Receipt = fa(faReceipt);
export const Salad = fa(faLeaf);
export const Sandwich = fa(faBurger);
export const Search = fa(faMagnifyingGlass);
export const Settings = fa(faGear);
export const ShieldCheck = fa(faShieldHalved);
export const ShoppingBag = fa(faBagShopping);
export const ShoppingBasket = fa(faBasketShopping);
export const Smartphone = fa(faMobileScreen);
export const Soup = fa(faBowlFood);
export const Sparkles = fa(faWandMagicSparkles);
export const Sun = fa(faSun);
export const Timer = fa(faStopwatch);
export const Trophy = fa(faTrophy);
export const UserCog = fa(faUserGear);
export const Users = fa(faUsers);
export const Utensils = fa(faUtensils);
export const UtensilsCrossed = fa(faPlateWheat);
export const Vault = fa(faVault);
export const Wallet = fa(faWallet);
export const Wine = fa(faWineGlass);
export const Check = fa(faCheck);
export const QrCode = fa(faQrcode);
export const Tv = fa(faTv);
export const X = fa(faXmark);
// E18 — hôtel
export const Broom = fa(faBroom);
export const CalendarDays = fa(faCalendarDays);
export const DoorOpen = fa(faDoorOpen);
export const IdCard = fa(faIdCard);
export const ChevronLeft = fa(faChevronLeft);
export const ChevronRight = fa(faChevronRight);
// E17 — portail du titulaire
export const Building2 = fa(faBuilding);
export const Copy = fa(faCopy);
export const LogOut = fa(faRightFromBracket);
export const MonitorSmartphone = fa(faDesktop);
// Catalogue (photo) et pages de connexion / inscription
export const ImagePlus = fa(faImage);
// Lot A — galerie d'images
export const Images = fa(faImages);
// Paiements, lot 2 — portail d'échange
export const Messages = fa(faComments);
export const Paperclip = fa(faPaperclip);
export const Send = fa(faPaperPlane);
export const Camera = fa(faCamera);
export const User = fa(faUser);
export const Mail = fa(faEnvelope);
export const Eye = fa(faEye);
export const EyeOff = fa(faEyeSlash);
export const MartiniGlass = fa(faMartiniGlass);
export const Store = fa(faStore);
export const MapPin = fa(faLocationDot);
export const Phone = fa(faPhone);
export const Download = fa(faDownload);
export const UserPlus = fa(faUserPlus);
export const KeyRound = fa(faKey);
export const UserSlash = fa(faUserSlash);
export const CloudUpload = fa(faCloudArrowUp);
