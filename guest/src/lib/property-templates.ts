// Property templates for creating new properties with default configurations

export interface PropertyTemplate {
  id: string
  name: string
  description: string
  defaults: {
    // Basic info
    name: string
    address: string
    wifi_name: string
    wifi_password: string
    contact_phone: string
    check_in_time: string
    check_out_time: string
    
    // House rules
    house_rules: string[]
    
    // Emergency contacts
    emergency_contacts: Array<{
      name: string
      phone: string
      type: 'host' | 'emergency' | 'local' | 'maintenance'
    }>
    
    // Content management defaults
    welcome_content: {
      welcome_message: string
      additional_info?: string
    }
    
    checkout_content: {
      checklist: string[]
      key_return: string
      cleaning_expectations: string
      review_reminder: string
    }
    
    // Local guide templates
    local_guide_categories: {
      dining: boolean
      attractions: boolean
      fitness: boolean
      groceries: boolean
      transportation: boolean
    }
  }
}

export const propertyTemplates: PropertyTemplate[] = [
  {
    id: 'luxury-urban',
    name: 'Luxury Urban Property',
    description: 'High-end property template for city locations with premium amenities',
    defaults: {
      name: 'Luxury Urban Residence',
      address: '',
      wifi_name: 'LuxuryGuest_Wifi',
      wifi_password: 'luxury@123secure',
      contact_phone: '',
      check_in_time: '16:00',
      check_out_time: '11:00',
      house_rules: [
        'No smoking anywhere on the premises',
        'No parties or events',
        'No pets allowed',
        'Maximum occupancy as specified in reservation',
        'Quiet hours 10 PM - 8 AM',
        'Please remove shoes in living areas',
        'No eating in bedrooms',
        'Report any damages immediately'
      ],
      emergency_contacts: [
        { name: 'Property Manager', phone: '', type: 'host' },
        { name: 'Emergency Services', phone: '911', type: 'emergency' },
        { name: 'Building Security', phone: '', type: 'local' },
        { name: 'Maintenance Emergency', phone: '', type: 'maintenance' }
      ],
      welcome_content: {
        welcome_message: 'Welcome to your luxury urban retreat! We hope you enjoy your stay in this beautiful space.',
        additional_info: 'Check out our local guide for the best dining and entertainment options nearby.'
      },
      checkout_content: {
        checklist: [
          'Turn off all lights and electronics',
          'Close and lock all windows',
          'Take out trash to designated area',
          'Leave keys as instructed',
          'Set thermostat to 72°F',
          'Check that all personal items are packed',
          'Ensure all doors are locked',
          'Turn off all appliances'
        ],
        key_return: 'Leave keys in the lockbox using the provided code',
        cleaning_expectations: 'Please leave the space tidy - dishes cleaned and beds unmade for fresh linens',
        review_reminder: 'We would greatly appreciate a review of your luxury stay!'
      },
      local_guide_categories: {
        dining: true,
        attractions: true,
        fitness: true,
        groceries: true,
        transportation: true
      }
    }
  },
  {
    id: 'family-suburban',
    name: 'Family Suburban Home',
    description: 'Family-friendly template for suburban properties with kid-friendly amenities',
    defaults: {
      name: 'Family Suburban Home',
      address: '',
      wifi_name: 'FamilyHome_Wifi',
      wifi_password: 'family@123safe',
      contact_phone: '',
      check_in_time: '15:00',
      check_out_time: '11:00',
      house_rules: [
        'No smoking anywhere on the property',
        'Families welcome - please supervise children',
        'Pets allowed with prior approval',
        'Maximum occupancy as specified',
        'Quiet hours 9 PM - 8 AM',
        'Please use coasters for drinks',
        'Keep doors locked at all times',
        'Pool area requires adult supervision'
      ],
      emergency_contacts: [
        { name: 'Host Family', phone: '', type: 'host' },
        { name: 'Emergency Services', phone: '911', type: 'emergency' },
        { name: 'Neighbor Contact', phone: '', type: 'local' },
        { name: 'Local Maintenance', phone: '', type: 'maintenance' }
      ],
      welcome_content: {
        welcome_message: 'Welcome to our family home! We hope you and your loved ones have a wonderful stay.',
        additional_info: 'There are board games in the living room and kid-friendly activities listed in our local guide.'
      },
      checkout_content: {
        checklist: [
          'Turn off all lights and TVs',
          'Close and lock all windows and doors',
          'Take out trash and recycling',
          'Leave keys on kitchen counter',
          'Set thermostat to 72°F',
          'Check all rooms for personal items',
          'Ensure pool area is secured',
          'Load and start dishwasher if used'
        ],
        key_return: 'Leave keys on the kitchen counter',
        cleaning_expectations: 'Please leave the space family-ready - dishes cleaned and common areas tidy',
        review_reminder: 'We hope your family had a great time! Please share your experience in a review.'
      },
      local_guide_categories: {
        dining: true,
        attractions: true,
        fitness: false,
        groceries: true,
        transportation: true
      }
    }
  },
  {
    id: 'business-executive',
    name: 'Business Executive Suite',
    description: 'Professional template for business travelers with work-focused amenities',
    defaults: {
      name: 'Executive Business Suite',
      address: '',
      wifi_name: 'BusinessSuite_Wifi',
      wifi_password: 'executive@123work',
      contact_phone: '',
      check_in_time: '14:00',
      check_out_time: '12:00',
      house_rules: [
        'No smoking anywhere in the suite',
        'Professional environment - no parties',
        'No pets allowed',
        'Maximum 2 guests',
        'Business hours respected - quiet after 10 PM',
        'No personal calls in common areas',
        'Keep workspace organized',
        'Report technical issues immediately'
      ],
      emergency_contacts: [
        { name: 'Business Manager', phone: '', type: 'host' },
        { name: 'Emergency Services', phone: '911', type: 'emergency' },
        { name: 'Building Concierge', phone: '', type: 'local' },
        { name: 'IT Support', phone: '', type: 'maintenance' }
      ],
      welcome_content: {
        welcome_message: 'Welcome to your executive suite! Everything you need for a productive stay has been provided.',
        additional_info: 'High-speed WiFi, printing services, and a dedicated workspace are available for your business needs.'
      },
      checkout_content: {
        checklist: [
          'Turn off all electronics and equipment',
          'Close and lock all windows',
          'Clear and organize workspace',
          'Leave keys with front desk',
          'Set thermostat to 70°F',
          'Check that all documents are secured',
          'Log out of all devices',
          'Ensure all business materials are packed'
        ],
        key_return: 'Return keys to the front desk or building management',
        cleaning_expectations: 'Please leave the workspace organized and ready for the next business guest',
        review_reminder: 'Your feedback helps us maintain our professional standards - please leave a review!'
      },
      local_guide_categories: {
        dining: true,
        attractions: false,
        fitness: true,
        groceries: false,
        transportation: true
      }
    }
  },
  {
    id: 'vacation-beach',
    name: 'Beach Vacation Rental',
    description: 'Relaxed template for beach or vacation properties focused on leisure',
    defaults: {
      name: 'Beach Vacation Paradise',
      address: '',
      wifi_name: 'BeachHouse_Wifi',
      wifi_password: 'vacation@123beach',
      contact_phone: '',
      check_in_time: '16:00',
      check_out_time: '10:00',
      house_rules: [
        'No smoking inside - outdoor areas only',
        'Beach parties welcome with consideration for neighbors',
        'Pets welcome on beach',
        'Rinse sand off before entering',
        'Quiet hours 11 PM - 7 AM',
        'Use beach towels for beach activities',
        'No glass containers on beach',
        'Report any beach safety concerns'
      ],
      emergency_contacts: [
        { name: 'Beach House Host', phone: '', type: 'host' },
        { name: 'Coast Guard Emergency', phone: '911', type: 'emergency' },
        { name: 'Beach Patrol', phone: '', type: 'local' },
        { name: 'Property Maintenance', phone: '', type: 'maintenance' }
      ],
      welcome_content: {
        welcome_message: 'Welcome to your beach paradise! Relax, unwind, and enjoy the ocean breeze.',
        additional_info: 'Beach chairs, umbrellas, and towels are provided. Check our guide for the best beach activities and seafood restaurants!'
      },
      checkout_content: {
        checklist: [
          'Turn off all lights and fans',
          'Close and lock all windows and doors',
          'Return beach equipment to storage',
          'Leave keys in lockbox',
          'Set AC to 75°F',
          'Check all rooms and beach areas for belongings',
          'Rinse and hang up beach towels',
          'Take out trash to outdoor bins'
        ],
        key_return: 'Place keys in the beach house lockbox',
        cleaning_expectations: 'Please rinse sand from floors and leave beach equipment clean and organized',
        review_reminder: 'Share your beach memories with a review - other beach lovers would appreciate it!'
      },
      local_guide_categories: {
        dining: true,
        attractions: true,
        fitness: false,
        groceries: true,
        transportation: false
      }
    }
  },
  {
    id: 'basic-template',
    name: 'Basic Property Template',
    description: 'Simple starter template with essential configurations',
    defaults: {
      name: 'New Property',
      address: '',
      wifi_name: 'Guest_Wifi',
      wifi_password: 'welcome123',
      contact_phone: '',
      check_in_time: '15:00',
      check_out_time: '11:00',
      house_rules: [
        'No smoking',
        'No parties',
        'Quiet hours 10 PM - 8 AM',
        'Keep property clean and tidy'
      ],
      emergency_contacts: [
        { name: 'Host', phone: '', type: 'host' },
        { name: 'Emergency Services', phone: '911', type: 'emergency' }
      ],
      welcome_content: {
        welcome_message: 'Welcome to your home away from home!'
      },
      checkout_content: {
        checklist: [
          'Turn off all lights and electronics',
          'Close and lock all windows',
          'Take out trash',
          'Leave keys as instructed',
          'Set thermostat to 72°F',
          'Check for personal items'
        ],
        key_return: 'Leave keys on kitchen counter',
        cleaning_expectations: 'Please leave the space tidy',
        review_reminder: 'We would appreciate a review of your stay!'
      },
      local_guide_categories: {
        dining: true,
        attractions: true,
        fitness: false,
        groceries: true,
        transportation: true
      }
    }
  }
]

export const getTemplateById = (id: string): PropertyTemplate | undefined => {
  return propertyTemplates.find(template => template.id === id)
}

export const getDefaultTemplate = (): PropertyTemplate => {
  return propertyTemplates[propertyTemplates.length - 1] // Return basic template as default
}
