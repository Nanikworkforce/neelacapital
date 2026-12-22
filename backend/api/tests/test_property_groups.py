"""Homes outside the original six buildings get their own group, units and figures."""
from types import SimpleNamespace

from django.test import SimpleTestCase

from api import pnl_service
from api.property_units_service import get_property_group_key


def home(name, address='', area=''):
    return SimpleNamespace(name=name, address=address, area=area, city='Houston', state='TX')


class PropertyGroupTests(SimpleTestCase):
    def test_new_streets(self):
        for prop, key in (
            (home('Main Street House', '123 Main St'), 'Main Street House'),
            (home('Unit 1', '123 Main St, Houston'), '123 Main St'),
            (home('Unit 1', '9 Oak Rd'), '9 Oak Rd'),
            (home('Park Avenue', '5 Park Avenue'), 'Park Avenue'),
        ):
            self.assertEqual(get_property_group_key(prop), key)

    def test_known_buildings(self):
        for prop, key in (
            (home('Unit 1', '7304 Avenue F Street,', 'Ave F'), 'Avenue F'),
            (home('Wooden', '903 Wooden Street,', 'Wooden'), 'Wooding St'),
            (home('Unit 4 - Erica', '7431 Avenue H'), 'Avenue H'),
        ):
            self.assertEqual(get_property_group_key(prop), key)

    def test_figures_are_not_borrowed_from_another_building(self):
        self.assertFalse(pnl_service.is_avenue_h_property(home('Park Avenue House')))
        self.assertFalse(pnl_service.is_avenue_f_property(home('Oak Ave Flats')))
        for name in ('Ave H', 'Avenue H', 'AveH', 'Ave. H'):
            self.assertTrue(pnl_service.is_avenue_h_property(home(name)), name)
