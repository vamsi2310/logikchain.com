import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Buildings,
  CheckCircle,
  PencilSimple,
  Plus,
  Prohibit,
  Star,
  Storefront,
  Truck,
} from "@phosphor-icons/react";
import { WorkspaceLayout, type NavItem } from "@/ui/Layout";
import { Badge, Button, Card, EmptyState, ErrorBanner, Input, Modal, Select } from "@/ui/primitives";
import { useSession } from "@/state/session";
import { useToast } from "@/state/toast";
import { useOnline } from "@/state/offline";
import { rustApi } from "@/api/microservices";
import { formatAppError, type FormattedError } from "@/api/errors";
import { Col } from "@/data/collections";
import { fetchCollectionWithFallback } from "@/data/firestore";
import type { ShopProfile, SupplierCompanyProfile, VehicleProfile } from "@/types/domain";
import { MERCHANT_NAV } from "@/pages/merchant/MerchantPages";
import { DRIVER_NAV } from "@/pages/vehicle/DriverPages";
import { SUPPLIER_NAV } from "@/pages/supplier/SupplierPages";

interface VillageOption {
  id: string;
  name: string;
  pincode: string;
}

function useVillageOptions() {
  const [villages, setVillages] = useState<VillageOption[]>([]);
  useEffect(() => {
    void fetchCollectionWithFallback<Record<string, unknown>>(
      Col.Villages,
      [],
      async () => (await rustApi.getHierarchy()).villages || [],
      150,
    )
      .then((rows) => {
        setVillages(
          rows
            .map((v) => ({
              id: String(v.id || v.villageId || ""),
              name: String(v.name || ""),
              pincode: String(v.pincode || ""),
            }))
            .filter((v) => v.id && v.name),
        );
      })
      .catch(() => {});
  }, []);
  return villages;
}

// ---------------------------------------------------------------------------
// 1. Merchant Shop Profile (1:N Shops/{shopId}) -> /shop-profile
// ---------------------------------------------------------------------------

export function ShopProfilePage() {
  const { profile } = useSession();
  const { online } = useOnline();
  const { push } = useToast();
  const villages = useVillageOptions();

  const [shops, setShops] = useState<ShopProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<FormattedError | null>(null);
  const [editing, setEditing] = useState<ShopProfile | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [shopName, setShopName] = useState("");
  const [villageId, setVillageId] = useState(profile?.villageId || "");
  const [address, setAddress] = useState("");
  const [landmark, setLandmark] = useState("");
  const [pincode, setPincode] = useState("");
  const [gstin, setGstin] = useState("");
  const [openingHours, setOpeningHours] = useState("");
  const [isPrimary, setIsPrimary] = useState(false);

  const [deactivatingShop, setDeactivatingShop] = useState<ShopProfile | null>(null);
  const [deactivateReason, setDeactivateReason] = useState("");

  const loadShops = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await rustApi.listMyShops({ mine: true });
      setShops((res.shops || []) as unknown as ShopProfile[]);
    } catch (err) {
      setError(formatAppError(err, "Load shops"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadShops();
  }, [loadShops]);

  function openAdd() {
    setEditing(null);
    setShopName("");
    setVillageId(profile?.villageId || villages[0]?.id || "");
    setAddress("");
    setLandmark("");
    setPincode("");
    setGstin("");
    setOpeningHours("07:00 - 21:00");
    setIsPrimary(shops.filter((s) => s.isActive !== false).length === 0);
    setModalOpen(true);
  }

  function openEdit(shop: ShopProfile) {
    setEditing(shop);
    setShopName(shop.shopName || "");
    setVillageId(shop.villageId || "");
    setAddress(shop.address || "");
    setLandmark(shop.landmark || "");
    setPincode(shop.pincode || "");
    setGstin(shop.gstin || "");
    setOpeningHours(shop.openingHours || "");
    setIsPrimary(Boolean(shop.isPrimary));
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!online) {
      push("Reconnect to save shop changes.", "error");
      return;
    }
    if (!shopName.trim() || !villageId.trim()) {
      push("Shop name and village are required.", "error");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        shopName: shopName.trim(),
        villageId: villageId.trim(),
        address: address.trim() || undefined,
        landmark: landmark.trim() || undefined,
        pincode: pincode.trim() || undefined,
        gstin: gstin.trim() || undefined,
        openingHours: openingHours.trim() || undefined,
        isPrimary,
      };
      if (editing) {
        await rustApi.updateShop(editing.shopId || editing.id, payload);
        push("Shop profile updated.", "success");
      } else {
        await rustApi.createShop(payload);
        push("Shop added to your profile.", "success");
      }
      setModalOpen(false);
      await loadShops();
    } catch (err) {
      push(formatAppError(err, "Save shop").message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeactivate(e: FormEvent) {
    e.preventDefault();
    if (!deactivatingShop || !deactivateReason.trim()) return;
    setSaving(true);
    try {
      await rustApi.deactivateShop(deactivatingShop.shopId || deactivatingShop.id, deactivateReason.trim());
      push("Shop deactivated.", "success");
      setDeactivatingShop(null);
      setDeactivateReason("");
      await loadShops();
    } catch (err) {
      push(formatAppError(err, "Deactivate shop").message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <WorkspaceLayout
      title="Shop Profile"
      roleLabel="Merchant"
      navItems={MERCHANT_NAV as NavItem[]}
      actions={
        <Button type="button" className="min-h-[44px]" disabled={!online} onClick={openAdd}>
          <Plus size={16} />
          Add Shop
        </Button>
      }
    >
      {!online && (
        <div className="rounded-xl border border-[#F59E0B] bg-[#FFFBEB] px-3 py-2 text-xs font-semibold text-[#92400E]">
          You are offline. Editing shop profiles requires live connectivity.
        </div>
      )}
      {error && (
        <ErrorBanner
          title={error.title}
          message={error.message}
          code={error.code}
          hint={error.hint}
          onDismiss={() => setError(null)}
        />
      )}

      <p className="text-xs text-[#526058]">
        Manage one or more pickup shops linked to your Merchant account. Personal details stay separate in your{" "}
        <strong>Personal Profile</strong>.
      </p>

      {loading ? (
        <Card className="p-6 text-xs text-[#526058]">Loading shops...</Card>
      ) : shops.length === 0 ? (
        <EmptyState
          icon={<Storefront size={24} />}
          title="No shops added yet"
          description="Add your first shop so Buyers and Suppliers can identify your pickup counter."
          action={
            <Button type="button" className="min-h-[44px]" disabled={!online} onClick={openAdd}>
              <Plus size={16} />
              Add First Shop
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {shops.map((shop) => {
            const villageName = villages.find((v) => v.id === shop.villageId)?.name || shop.villageId;
            const active = shop.isActive !== false;
            return (
              <Card key={shop.shopId || shop.id} className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Storefront size={16} className="text-[#0A7B71] shrink-0" />
                      <h2 className="text-base font-bold text-[#141A16] truncate">{shop.shopName}</h2>
                    </div>
                    <div className="text-xs text-[#526058] mt-0.5">{villageName}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {shop.isPrimary && (
                      <Badge tone="info">
                        <Star size={11} className="inline mr-0.5" /> Primary
                      </Badge>
                    )}
                    <Badge tone={active ? "accent" : "neutral"}>{active ? "active" : "inactive"}</Badge>
                  </div>
                </div>
                <div className="text-xs text-[#526058] space-y-1">
                  {shop.address && <div>Address: <strong className="text-[#141A16]">{shop.address}</strong></div>}
                  {shop.landmark && <div>Landmark: <strong className="text-[#141A16]">{shop.landmark}</strong></div>}
                  {shop.pincode && <div>Pincode: <strong className="text-[#141A16]">{shop.pincode}</strong></div>}
                  {shop.gstin && <div>GSTIN: <strong className="text-[#141A16]">{shop.gstin}</strong></div>}
                  {shop.openingHours && <div>Hours: <strong className="text-[#141A16]">{shop.openingHours}</strong></div>}
                </div>
                {active && (
                  <div className="flex flex-wrap gap-2 pt-1 border-t border-[#E2E6E1]">
                    <Button type="button" size="sm" variant="secondary" className="min-h-[44px]" disabled={!online} onClick={() => openEdit(shop)}>
                      <PencilSimple size={14} /> Edit
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="min-h-[44px] text-[#B42318]"
                      disabled={!online}
                      onClick={() => {
                        setDeactivatingShop(shop);
                        setDeactivateReason("");
                      }}
                    >
                      <Prohibit size={14} /> Deactivate
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={modalOpen} title={editing ? "Edit Shop" : "Add Shop"} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} className="space-y-3">
          <Input label="Shop Name" value={shopName} onChange={(e) => setShopName(e.target.value)} required placeholder="Sri Lakshmi Kirana" />
          <Select label="Village" value={villageId} onChange={(e) => setVillageId(e.target.value)} required>
            {!villageId && <option value="">Select village</option>}
            {villages.map((v) => (
              <option key={v.id} value={v.id}>{v.name} ({v.pincode})</option>
            ))}
          </Select>
          <Input label="Street Address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Main Bazaar Road" />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="Landmark" value={landmark} onChange={(e) => setLandmark(e.target.value)} placeholder="Near Bus Stand" />
            <Input label="Pincode" value={pincode} onChange={(e) => setPincode(e.target.value)} placeholder="523274" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="GSTIN (optional)" value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder="37ABCDE1234F1Z5" />
            <Input label="Opening Hours" value={openingHours} onChange={(e) => setOpeningHours(e.target.value)} placeholder="07:00 - 21:00" />
          </div>
          <label className="flex items-center gap-2 min-h-[44px] text-xs font-semibold text-[#141A16] cursor-pointer">
            <input type="checkbox" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} className="h-4 w-4 accent-[#0A7B71]" />
            Set as primary pickup shop
          </label>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
            <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" loading={saving} className="min-h-[44px]">Save Shop</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(deactivatingShop)} title="Deactivate Shop" subtitle={deactivatingShop?.shopName} onClose={() => setDeactivatingShop(null)}>
        <form onSubmit={handleDeactivate} className="space-y-3">
          <Input
            label="Reason for deactivation"
            value={deactivateReason}
            onChange={(e) => setDeactivateReason(e.target.value)}
            required
            placeholder="Temporarily closed / relocated"
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
            <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => setDeactivatingShop(null)}>Cancel</Button>
            <Button type="submit" variant="danger" loading={saving} disabled={!deactivateReason.trim()} className="min-h-[44px]">
              Confirm Deactivate
            </Button>
          </div>
        </form>
      </Modal>
    </WorkspaceLayout>
  );
}

// ---------------------------------------------------------------------------
// 2. Driver Vehicle Profile (1:N Vehicles/{vehicleId}) -> /vehicle-profile
// ---------------------------------------------------------------------------

export function VehicleProfilePage() {
  const { online } = useOnline();
  const { push } = useToast();

  const [vehicles, setVehicles] = useState<VehicleProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<FormattedError | null>(null);
  const [editing, setEditing] = useState<VehicleProfile | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [vehicleNumber, setVehicleNumber] = useState("");
  const [vehicleType, setVehicleType] = useState("mini_truck");
  const [capacityKg, setCapacityKg] = useState("");
  const [capacityVolumeL, setCapacityVolumeL] = useState("");
  const [refrigerated, setRefrigerated] = useState(false);
  const [rcNumber, setRcNumber] = useState("");
  const [insuranceValidTill, setInsuranceValidTill] = useState("");
  const [isPrimary, setIsPrimary] = useState(false);

  const [deactivatingVehicle, setDeactivatingVehicle] = useState<VehicleProfile | null>(null);
  const [deactivateReason, setDeactivateReason] = useState("");

  const loadVehicles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await rustApi.listMyVehicles({ mine: true });
      setVehicles((res.vehicles || []) as unknown as VehicleProfile[]);
    } catch (err) {
      setError(formatAppError(err, "Load vehicles"));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadVehicles();
  }, [loadVehicles]);

  function openAdd() {
    setEditing(null);
    setVehicleNumber("");
    setVehicleType("mini_truck");
    setCapacityKg("");
    setCapacityVolumeL("");
    setRefrigerated(false);
    setRcNumber("");
    setInsuranceValidTill("");
    setIsPrimary(vehicles.filter((v) => v.isActive !== false).length === 0);
    setModalOpen(true);
  }

  function openEdit(v: VehicleProfile) {
    setEditing(v);
    setVehicleNumber(v.vehicleNumber || "");
    setVehicleType(v.vehicleType || "mini_truck");
    setCapacityKg(v.capacityKg != null ? String(v.capacityKg) : "");
    setCapacityVolumeL(v.capacityVolumeL != null ? String(v.capacityVolumeL) : "");
    setRefrigerated(Boolean(v.refrigerated));
    setRcNumber(v.rcNumber || "");
    setInsuranceValidTill(v.insuranceValidTill || "");
    setIsPrimary(Boolean(v.isPrimary));
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!online) {
      push("Reconnect to save vehicle changes.", "error");
      return;
    }
    if (!vehicleNumber.trim()) {
      push("Vehicle registration number is required.", "error");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        vehicleNumber: vehicleNumber.trim().toUpperCase(),
        vehicleType,
        capacityKg: capacityKg.trim() ? Number(capacityKg) : undefined,
        capacityVolumeL: capacityVolumeL.trim() ? Number(capacityVolumeL) : undefined,
        refrigerated,
        rcNumber: rcNumber.trim() || undefined,
        insuranceValidTill: insuranceValidTill.trim() || undefined,
        isPrimary,
      };
      if (editing) {
        await rustApi.updateVehicle(editing.vehicleId || editing.id, payload);
        push("Vehicle profile updated.", "success");
      } else {
        await rustApi.createVehicle(payload);
        push("Vehicle added to your profile.", "success");
      }
      setModalOpen(false);
      await loadVehicles();
    } catch (err) {
      push(formatAppError(err, "Save vehicle").message, "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeactivate(e: FormEvent) {
    e.preventDefault();
    if (!deactivatingVehicle || !deactivateReason.trim()) return;
    setSaving(true);
    try {
      await rustApi.deactivateVehicle(deactivatingVehicle.vehicleId || deactivatingVehicle.id, deactivateReason.trim());
      push("Vehicle deactivated.", "success");
      setDeactivatingVehicle(null);
      setDeactivateReason("");
      await loadVehicles();
    } catch (err) {
      push(formatAppError(err, "Deactivate vehicle").message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <WorkspaceLayout
      title="Vehicle Profile"
      roleLabel="Driver"
      navItems={DRIVER_NAV as NavItem[]}
      actions={
        <Button type="button" className="min-h-[44px]" disabled={!online} onClick={openAdd}>
          <Plus size={16} />
          Add Vehicle
        </Button>
      }
    >
      {!online && (
        <div className="rounded-xl border border-[#F59E0B] bg-[#FFFBEB] px-3 py-2 text-xs font-semibold text-[#92400E]">
          You are offline. Editing vehicle profiles requires live connectivity.
        </div>
      )}
      {error && (
        <ErrorBanner
          title={error.title}
          message={error.message}
          code={error.code}
          hint={error.hint}
          onDismiss={() => setError(null)}
        />
      )}

      <p className="text-xs text-[#526058]">
        Manage one or more vehicles linked to your Driver account. Personal details stay separate in your{" "}
        <strong>Personal Profile</strong>.
      </p>

      {loading ? (
        <Card className="p-6 text-xs text-[#526058]">Loading vehicles...</Card>
      ) : vehicles.length === 0 ? (
        <EmptyState
          icon={<Truck size={24} />}
          title="No vehicles added yet"
          description="Register your vehicle details so Suppliers and Buyers can identify your delivery truck."
          action={
            <Button type="button" className="min-h-[44px]" disabled={!online} onClick={openAdd}>
              <Plus size={16} />
              Add First Vehicle
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {vehicles.map((v) => {
            const active = v.isActive !== false;
            return (
              <Card key={v.vehicleId || v.id} className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Truck size={16} className="text-[#0A7B71] shrink-0" />
                      <h2 className="text-base font-bold text-[#141A16] tabular-nums">{v.vehicleNumber}</h2>
                    </div>
                    <div className="text-xs text-[#526058] capitalize mt-0.5">{String(v.vehicleType || "").replace(/_/g, " ")}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {v.isPrimary && (
                      <Badge tone="info">
                        <Star size={11} className="inline mr-0.5" /> Primary
                      </Badge>
                    )}
                    {v.refrigerated && <Badge tone="warning">Refrigerated</Badge>}
                    <Badge tone={active ? "accent" : "neutral"}>{active ? "active" : "inactive"}</Badge>
                  </div>
                </div>
                <div className="text-xs text-[#526058] space-y-1 tabular-nums">
                  {v.capacityKg != null && <div>Capacity (weight): <strong className="text-[#141A16]">{v.capacityKg} kg</strong></div>}
                  {v.capacityVolumeL != null && <div>Capacity (volume): <strong className="text-[#141A16]">{v.capacityVolumeL} L</strong></div>}
                  {v.rcNumber && <div>RC Number: <strong className="text-[#141A16]">{v.rcNumber}</strong></div>}
                  {v.insuranceValidTill && <div>Insurance Valid Till: <strong className="text-[#141A16]">{v.insuranceValidTill}</strong></div>}
                </div>
                {active && (
                  <div className="flex flex-wrap gap-2 pt-1 border-t border-[#E2E6E1]">
                    <Button type="button" size="sm" variant="secondary" className="min-h-[44px]" disabled={!online} onClick={() => openEdit(v)}>
                      <PencilSimple size={14} /> Edit
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="min-h-[44px] text-[#B42318]"
                      disabled={!online}
                      onClick={() => {
                        setDeactivatingVehicle(v);
                        setDeactivateReason("");
                      }}
                    >
                      <Prohibit size={14} /> Deactivate
                    </Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={modalOpen} title={editing ? "Edit Vehicle" : "Add Vehicle"} onClose={() => setModalOpen(false)}>
        <form onSubmit={handleSave} className="space-y-3">
          <Input label="Registration Number" value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} required placeholder="AP 27 Z 4821" />
          <Select label="Vehicle Type" value={vehicleType} onChange={(e) => setVehicleType(e.target.value)}>
            <option value="mini_truck">Mini Truck</option>
            <option value="van">Van</option>
            <option value="tempo">Tempo</option>
            <option value="auto">Auto Carrier</option>
            <option value="two_wheeler">Two Wheeler</option>
          </Select>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="Capacity (kg)" type="number" min="0" value={capacityKg} onChange={(e) => setCapacityKg(e.target.value)} placeholder="1000" />
            <Input label="Capacity (L)" type="number" min="0" value={capacityVolumeL} onChange={(e) => setCapacityVolumeL(e.target.value)} placeholder="800" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label="RC Number (optional)" value={rcNumber} onChange={(e) => setRcNumber(e.target.value)} />
            <Input label="Insurance Valid Till" type="date" value={insuranceValidTill} onChange={(e) => setInsuranceValidTill(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <label className="flex items-center gap-2 min-h-[44px] text-xs font-semibold text-[#141A16] cursor-pointer">
              <input type="checkbox" checked={refrigerated} onChange={(e) => setRefrigerated(e.target.checked)} className="h-4 w-4 accent-[#0A7B71]" />
              Refrigerated / cold-chain vehicle
            </label>
            <label className="flex items-center gap-2 min-h-[44px] text-xs font-semibold text-[#141A16] cursor-pointer">
              <input type="checkbox" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} className="h-4 w-4 accent-[#0A7B71]" />
              Set as primary vehicle
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
            <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" loading={saving} className="min-h-[44px]">Save Vehicle</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(deactivatingVehicle)} title="Deactivate Vehicle" subtitle={deactivatingVehicle?.vehicleNumber} onClose={() => setDeactivatingVehicle(null)}>
        <form onSubmit={handleDeactivate} className="space-y-3">
          <Input
            label="Reason for deactivation"
            value={deactivateReason}
            onChange={(e) => setDeactivateReason(e.target.value)}
            required
            placeholder="Sold / under maintenance"
          />
          <div className="flex justify-end gap-2 pt-2 border-t border-[#E2E6E1]">
            <Button type="button" variant="secondary" className="min-h-[44px]" onClick={() => setDeactivatingVehicle(null)}>Cancel</Button>
            <Button type="submit" variant="danger" loading={saving} disabled={!deactivateReason.trim()} className="min-h-[44px]">
              Confirm Deactivate
            </Button>
          </div>
        </form>
      </Modal>
    </WorkspaceLayout>
  );
}

// ---------------------------------------------------------------------------
// 3. Supplier Company Profile (SupplierProfiles/{supplierId}) -> /company-profile
// ---------------------------------------------------------------------------

export function CompanyProfilePage() {
  const { profile } = useSession();
  const { online } = useOnline();
  const { push } = useToast();
  const villages = useVillageOptions();

  const supplierId = profile?.supplierId || profile?.id || "";

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<FormattedError | null>(null);
  const [kycStatus, setKycStatus] = useState<"pending" | "verified" | "rejected">("pending");

  const [companyName, setCompanyName] = useState(profile?.companyName || "");
  const [legalName, setLegalName] = useState("");
  const [gstNumber, setGstNumber] = useState(profile?.gstNumber || "");
  const [fssaiNumber, setFssaiNumber] = useState("");
  const [depotAddress, setDepotAddress] = useState(profile?.shopDetails || "");
  const [villageId, setVillageId] = useState(profile?.villageId || "");
  const [regionServed, setRegionServed] = useState(profile?.regionServed || "");
  const [contactEmail, setContactEmail] = useState(profile?.email || "");
  const [vehicleCount, setVehicleCount] = useState(profile?.vehicleCount != null ? String(profile.vehicleCount) : "");

  useEffect(() => {
    if (!supplierId) return;
    setLoading(true);
    setError(null);
    void rustApi
      .getSupplierCompanyProfile(supplierId)
      .then((res) => {
        const cp = res.companyProfile as unknown as SupplierCompanyProfile | null;
        if (!cp) return;
        setCompanyName(cp.companyName || profile?.companyName || "");
        setLegalName(cp.legalName || "");
        setGstNumber(cp.gstNumber || profile?.gstNumber || "");
        setFssaiNumber(cp.fssaiNumber || "");
        setDepotAddress(cp.depotAddress || profile?.shopDetails || "");
        setVillageId(cp.villageId || profile?.villageId || "");
        setRegionServed(cp.regionServed || profile?.regionServed || "");
        setContactEmail(cp.contactEmail || profile?.email || "");
        setVehicleCount(cp.vehicleCount != null ? String(cp.vehicleCount) : "");
        setKycStatus(cp.kycStatus || "pending");
      })
      .catch((err) => setError(formatAppError(err, "Load company profile")))
      .finally(() => setLoading(false));
  }, [supplierId, profile]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!online) {
      push("Reconnect to update company profile.", "error");
      return;
    }
    if (!companyName.trim()) {
      push("Company name is required.", "error");
      return;
    }
    setSaving(true);
    try {
      await rustApi.upsertSupplierCompanyProfile(supplierId, {
        companyName: companyName.trim(),
        legalName: legalName.trim() || undefined,
        gstNumber: gstNumber.trim() || undefined,
        fssaiNumber: fssaiNumber.trim() || undefined,
        depotAddress: depotAddress.trim() || undefined,
        villageId: villageId.trim() || undefined,
        regionServed: regionServed.trim() || undefined,
        contactEmail: contactEmail.trim() || undefined,
        vehicleCount: vehicleCount.trim() ? Number(vehicleCount) : undefined,
      });
      push("Company profile saved.", "success");
    } catch (err) {
      push(formatAppError(err, "Save company profile").message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <WorkspaceLayout title="Company Profile" roleLabel="Supplier" navItems={SUPPLIER_NAV as NavItem[]}>
      {!online && (
        <div className="rounded-xl border border-[#F59E0B] bg-[#FFFBEB] px-3 py-2 text-xs font-semibold text-[#92400E]">
          You are offline. Updating company profile requires live connectivity.
        </div>
      )}
      {error && (
        <ErrorBanner
          title={error.title}
          message={error.message}
          code={error.code}
          hint={error.hint}
          onDismiss={() => setError(null)}
        />
      )}

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E2E6E1]">
          <div className="flex items-center gap-2">
            <Buildings size={18} className="text-[#0A7B71]" />
            <div>
              <div className="text-sm font-bold text-[#141A16]">{companyName || "Company Profile"}</div>
              <div className="text-xs text-[#526058]">
                Shown to Buyers, Merchants, and Drivers separately from your Personal Profile.
              </div>
            </div>
          </div>
          <Badge tone={kycStatus === "verified" ? "accent" : kycStatus === "rejected" ? "danger" : "warning"}>
            KYC: {kycStatus}
          </Badge>
        </div>

        {loading ? (
          <div className="py-6 text-xs text-[#526058]">Loading company profile...</div>
        ) : (
          <form onSubmit={handleSave} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="Company / Brand Name" value={companyName} onChange={(e) => setCompanyName(e.target.value)} required placeholder="Heritage Milk" />
              <Input label="Registered Legal Name" value={legalName} onChange={(e) => setLegalName(e.target.value)} placeholder="Heritage Foods Ltd" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="GST Number" value={gstNumber} onChange={(e) => setGstNumber(e.target.value)} placeholder="37ABCDE1234F1Z5" />
              <Input label="FSSAI License (optional)" value={fssaiNumber} onChange={(e) => setFssaiNumber(e.target.value)} />
            </div>
            <Input label="Depot / Warehouse Address" value={depotAddress} onChange={(e) => setDepotAddress(e.target.value)} placeholder="Industrial Estate, Ongole" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Select label="Home Village / Hub" value={villageId} onChange={(e) => setVillageId(e.target.value)}>
                {!villageId && <option value="">Select village hub</option>}
                {villages.map((v) => (
                  <option key={v.id} value={v.id}>{v.name} ({v.pincode})</option>
                ))}
              </Select>
              <Input label="Region Served" value={regionServed} onChange={(e) => setRegionServed(e.target.value)} placeholder="Prakasam District" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input label="Business Email" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="ops@example.com" />
              <Input label="Fleet Vehicle Count" type="number" min="0" value={vehicleCount} onChange={(e) => setVehicleCount(e.target.value)} placeholder="4" />
            </div>
            <div className="flex justify-end pt-2 border-t border-[#E2E6E1]">
              <Button type="submit" loading={saving} disabled={!online} className="min-h-[44px]">
                <CheckCircle size={16} />
                Save Company Profile
              </Button>
            </div>
          </form>
        )}
      </Card>
    </WorkspaceLayout>
  );
}
