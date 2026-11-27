from decimal import Decimal

from django.core.management.base import BaseCommand

from api.models import Property
from api.property_units_service import sync_units_for_property

D = Decimal

# Public listing Property.id → (monthly rent, rent with utilities or None).
# Rent with utilities equal to rent means all bills are included.
LISTING_PRICES = {
    # 6705 Sherman Street
    3: (D("1550.00"), D("1750.00")),  # Unit 1
    6: (D("1550.00"), D("1750.00")),  # Unit 2 (Urban Nesting)
    # 6707 Sherman Street — all bills included
    7: (D("1100.00"), D("1100.00")),  # Unit 3
    8: (D("1100.00"), D("1100.00")),  # Unit 4
    9: (D("1100.00"), D("1100.00")),  # Unit 5
    10: (D("1100.00"), D("1100.00")),  # Unit 6
    # Avenue Q
    1: (D("1550.00"), D("1750.00")),  # Unit A
    2: (D("1550.00"), D("1750.00")),  # Unit B (Eado Escape)
    4: (D("1300.00"), D("1000.00")),  # Unit C
    5: (D("1000.00"), D("1000.00")),  # Unit D (Eado Studio) — all bills included
    # Avenue H — bills not included
    11: (D("1300.00"), None),  # Unit 1 (The Hideaway) 7425
    12: (D("1200.00"), None),  # Unit 2 (Little H House) 7427
    13: (D("1200.00"), None),  # Unit 3 (Sweet Home) 7429
    14: (D("850.00"), None),  # Unit 4 (Erica) 7431
    # 70th Street
    15: (D("800.00"), None),  # Unit 1
    27: (D("800.00"), None),  # Unit 2
    28: (D("1000.00"), None),  # Unit 3
    29: (D("800.00"), None),  # Unit 4
    # Avenue F
    33: (D("900.00"), None),  # Unit 1
    34: (D("900.00"), None),  # Unit 2
    35: (D("900.00"), None),  # Unit 3
    36: (D("1200.00"), None),  # Unit 4
    # Wooding Street
    30: (D("1150.00"), None),  # Unit 1
    31: (D("1100.00"), None),  # Unit 2 (Cozy Suite)
    32: (D("1100.00"), None),  # Unit 3
}

ADDRESS_FIXES = {
    3: "6705 Sherman Street, Unit 1, Houston, TX",
}

# Property.id → (bedrooms, bathrooms)
BED_BATH_FIXES = {
    33: (2, D("1.0")),  # Avenue F Unit 1
    34: (2, D("1.0")),  # Avenue F Unit 2
    35: (1, D("1.0")),  # Avenue F Unit 3
    36: (1, D("1.0")),  # Avenue F Unit 4
}

WASHER_DRYER = "Washer and dryer"


class Command(BaseCommand):
    help = "Update advertised website listing prices and sync unit monthly_rent"

    def handle(self, *args, **options):
        changed = 0
        for prop_id, (price, with_utils) in LISTING_PRICES.items():
            prop = Property.objects.filter(pk=prop_id).first()
            if not prop:
                self.stdout.write(self.style.WARNING(f"Missing property id={prop_id}"))
                continue
            fields = []
            if prop.price != price:
                prop.price = price
                fields.append("price")
            if prop.price_with_utilities != with_utils:
                prop.price_with_utilities = with_utils
                fields.append("price_with_utilities")
            new_address = ADDRESS_FIXES.get(prop_id)
            if new_address and prop.address != new_address:
                prop.address = new_address
                fields.append("address")
            bed_bath = BED_BATH_FIXES.get(prop_id)
            if bed_bath and (prop.bedrooms, prop.bathrooms) != bed_bath:
                prop.bedrooms, prop.bathrooms = bed_bath
                fields += ["bedrooms", "bathrooms"]
            items = list(prop.furnishings_breakdown or [])
            if not any("washer" in str(i).lower() for i in items):
                prop.furnishings_breakdown = items + [WASHER_DRYER]
                fields.append("furnishings_breakdown")
            # Default deposit = one month's rent when unset (keeps manual edits later).
            if prop.deposit is None:
                prop.deposit = price
                fields.append("deposit")
            if fields:
                prop.save(update_fields=fields)
                changed += 1
                self.stdout.write(
                    f"{prop.id} {prop.name}: {price} / {with_utils} ({', '.join(fields)})"
                )
            else:
                self.stdout.write(f"{prop.id} {prop.name}: already up to date")

        all_props = list(Property.objects.all())
        for prop in all_props:
            sync_units_for_property(prop, all_props)

        self.stdout.write(self.style.SUCCESS(f"Updated {changed} listings."))
