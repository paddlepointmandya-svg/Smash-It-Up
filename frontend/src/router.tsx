import type { ComponentType } from "react";
import { Navigate, type RouteObject, createBrowserRouter } from "react-router";
import { BookPage } from "./customer/BookPage";
import { CheckoutPage } from "./customer/CheckoutPage";
import { ConfirmationPage } from "./customer/ConfirmationPage";
import { AppColumn, CustomerLayout } from "./customer/CustomerLayout";
import { MyBookingsPage } from "./customer/MyBookingsPage";
import { MockPayPage, PaymentStatusPage } from "./customer/PaymentPages";
import { QrEntryPage } from "./customer/QrEntryPage";
import { AdminNotFound, BootFallback, NotFoundPage, RouteError } from "./shell";
import { DirectionsPage } from "./site/pages/DirectionsPage";
import { HomePage } from "./site/pages/HomePage";

/**
 * Booking pages ship in the main bundle: a player scanning a court QR code on mobile data should never wait on
 * a second request. The home page is in the main bundle too (its 3D scene loads separately, after first paint);
 * the other showcase pages and the desk are split per page with route `lazy`.
 */
const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => ({
  lazy: () => load().then((m) => ({ Component: m[name] })),
});

export const routes: RouteObject[] = [
  {
    id: "root",
    HydrateFallback: BootFallback,
    ErrorBoundary: RouteError,
    children: [
      {
        Component: CustomerLayout,
        children: [
          {
            // Pathless boundary inside the layout keeps the header and footer on screen when a page fails.
            ErrorBoundary: RouteError,
            children: [
              { index: true, Component: HomePage },
              { path: "play", ...page(() => import("./site/pages/PlayPage"), "PlayPage") },
              { path: "pricing", ...page(() => import("./site/pages/PricingPage"), "PricingPage") },
              { path: "packages", element: <Navigate to="/pricing" replace /> },
              { path: "tour", ...page(() => import("./site/pages/TourPage"), "TourPage") },
              { path: "gallery", ...page(() => import("./site/pages/GalleryPage"), "GalleryPage") },
              { path: "about", ...page(() => import("./site/pages/AboutPage"), "AboutPage") },
              { path: "contact", ...page(() => import("./site/pages/VisitPage"), "VisitPage") },
              { path: "faq", ...page(() => import("./site/pages/FaqPage"), "FaqPage") },
              { path: "privacy", ...page(() => import("./site/pages/PolicyPage"), "PrivacyPage") },
              { path: "terms", ...page(() => import("./site/pages/PolicyPage"), "TermsPage") },
              { path: "cancellation-policy", ...page(() => import("./site/pages/PolicyPage"), "CancellationPage") },
              {
                Component: AppColumn,
                children: [
                  { path: "book", Component: BookPage },
                  { path: "book/:courtSlug", Component: BookPage },
                  { path: "q/:code", Component: QrEntryPage },
                  { path: "checkout", Component: CheckoutPage },
                  { path: "pay/mock/:orderId", Component: MockPayPage },
                  { path: "booking-status/:bookingId", Component: PaymentStatusPage },
                  { path: "booking/:reference", Component: ConfirmationPage },
                  { path: "my-bookings", Component: MyBookingsPage },
                  { path: "*", Component: NotFoundPage },
                ],
              },
            ],
          },
        ],
      },
      // Printed "Find us" QR code (ADR-030): straight to Google Maps, no site chrome.
      { path: "directions", Component: DirectionsPage },
      {
        path: "admin/login",
        lazy: () => import("./admin/LoginPage").then((m) => ({ Component: m.LoginPage })),
      },
      {
        path: "admin",
        lazy: () => import("./admin/AdminLayout").then((m) => ({ Component: m.AdminLayout })),
        children: [
          {
            ErrorBoundary: RouteError,
            children: [
              { index: true, lazy: () => import("./admin/LivePage").then((m) => ({ Component: m.LivePage })) },
              { path: "walk-in", lazy: () => import("./admin/WalkInPage").then((m) => ({ Component: m.WalkInPage })) },
              { path: "money", lazy: () => import("./admin/finance/MoneyPage").then((m) => ({ Component: m.MoneyPage })) },
              {
                path: "day-close",
                lazy: () => import("./admin/finance/DayClosePage").then((m) => ({ Component: m.DayClosePage })),
              },
              { path: "requests", lazy: () => import("./admin/RequestsPage").then((m) => ({ Component: m.RequestsPage })) },
              { path: "bookings", lazy: () => import("./admin/BookingsPage").then((m) => ({ Component: m.BookingsPage })) },
              { path: "check-in", lazy: () => import("./admin/CheckInPage").then((m) => ({ Component: m.CheckInPage })) },
              { path: "qr", lazy: () => import("./admin/QrPage").then((m) => ({ Component: m.QrPage })) },
              { path: "courts", lazy: () => import("./admin/CourtsPage").then((m) => ({ Component: m.CourtsPage })) },
              { path: "pricing", lazy: () => import("./admin/PricingPage").then((m) => ({ Component: m.PricingPage })) },
              { path: "settings", lazy: () => import("./admin/SettingsPage").then((m) => ({ Component: m.SettingsPage })) },
              { path: "staff", lazy: () => import("./admin/StaffPage").then((m) => ({ Component: m.StaffPage })) },
              { path: "shop", lazy: () => import("./admin/ShopPage").then((m) => ({ Component: m.ShopPage })) },
              { path: "equipment", lazy: () => import("./admin/EquipmentPage").then((m) => ({ Component: m.EquipmentPage })) },
              { path: "stock", lazy: () => import("./admin/StockPage").then((m) => ({ Component: m.StockPage })) },
              { path: "*", Component: AdminNotFound },
            ],
          },
        ],
      },
    ],
  },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
