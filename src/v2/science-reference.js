/**
 * Pedagogo Desk V2 — Offline BSEd Major in Science Reference & CHED Catalog
 * Pure zero-dependency ES module mirrored 1:1 with `@journey/shared/src/pedagogo/science-reference.ts`.
 */

export const BSED_SCIENCE_BRANCHES = [
  { id: 'biology', label: 'Biological Sciences', shortLabel: 'Biology', colorToken: 'green' },
  { id: 'chemistry', label: 'Chemical Sciences', shortLabel: 'Chemistry', colorToken: 'teal' },
  { id: 'physics', label: 'Physical Sciences', shortLabel: 'Physics', colorToken: 'indigo' },
  { id: 'earth_space', label: 'Earth & Space Sciences', shortLabel: 'Earth & Space', colorToken: 'amber' },
  { id: 'science_profed', label: 'Science Pedagogy & ProfEd', shortLabel: 'Science ProfEd', colorToken: 'violet' },
  { id: 'general', label: 'General Education', shortLabel: 'GenEd', colorToken: 'rose' },
];

export const DEPED_SCIENCE_DOMAINS = [
  'Living Things & Their Environment',
  'Matter',
  'Force, Motion & Energy',
  'Earth & Space',
];

export const CHED_BSED_SCIENCE_CATALOG = [
  // Biological Sciences
  { code: 'BIO 101', title: 'General Zoology', branch: 'biology', colorToken: 'green', hasLab: true },
  { code: 'BIO 102', title: 'General Botany', branch: 'biology', colorToken: 'green', hasLab: true },
  { code: 'BIO 201', title: 'Anatomy and Physiology', branch: 'biology', colorToken: 'green', hasLab: true },
  { code: 'BIO 202', title: 'Genetics', branch: 'biology', colorToken: 'green', hasLab: true },
  { code: 'BIO 203', title: 'Cell and Molecular Biology', branch: 'biology', colorToken: 'green', hasLab: true },
  { code: 'BIO 301', title: 'Microbiology and Parasitology', branch: 'biology', colorToken: 'green', hasLab: true },
  { code: 'BIO 302', title: 'Ecology and Environmental Science', branch: 'biology', colorToken: 'green', hasLab: true },

  // Chemical Sciences
  { code: 'CHEM 101', title: 'Inorganic Chemistry', branch: 'chemistry', colorToken: 'teal', hasLab: true },
  { code: 'CHEM 201', title: 'Organic Chemistry', branch: 'chemistry', colorToken: 'teal', hasLab: true },
  { code: 'CHEM 202', title: 'Analytical Chemistry', branch: 'chemistry', colorToken: 'teal', hasLab: true },
  { code: 'CHEM 301', title: 'Biochemistry', branch: 'chemistry', colorToken: 'teal', hasLab: true },

  // Physical Sciences
  { code: 'PHYS 101', title: 'Mechanics and Heat', branch: 'physics', colorToken: 'indigo', hasLab: true },
  { code: 'PHYS 201', title: 'Electricity and Magnetism', branch: 'physics', colorToken: 'indigo', hasLab: true },
  { code: 'PHYS 202', title: 'Thermodynamics, Waves and Optics', branch: 'physics', colorToken: 'indigo', hasLab: true },
  { code: 'PHYS 301', title: 'Modern Physics', branch: 'physics', colorToken: 'indigo', hasLab: true },

  // Earth & Space Sciences
  { code: 'ESCI 101', title: 'Earth Science and Geology', branch: 'earth_space', colorToken: 'amber', hasLab: true },
  { code: 'ESCI 201', title: 'Meteorology', branch: 'earth_space', colorToken: 'amber', hasLab: false },
  { code: 'ESCI 202', title: 'Astronomy', branch: 'earth_space', colorToken: 'amber', hasLab: false },

  // Science Pedagogy & ProfEd
  { code: 'SCED 201', title: 'Methods of Teaching Science', branch: 'science_profed', colorToken: 'violet', hasLab: false },
  { code: 'SCED 202', title: 'Technology for Science Instruction', branch: 'science_profed', colorToken: 'violet', hasLab: false },
  { code: 'SCED 301', title: 'Assessment and Evaluation in Science', branch: 'science_profed', colorToken: 'violet', hasLab: false },
  { code: 'SCED 302', title: 'Research in Science Education', branch: 'science_profed', colorToken: 'violet', hasLab: false },
  { code: 'PROFED 101', title: 'The Child and Adolescent Learners', branch: 'science_profed', colorToken: 'violet', hasLab: false },
  { code: 'PROFED 102', title: 'Facilitating Learner-Centered Teaching', branch: 'science_profed', colorToken: 'violet', hasLab: false },
];

export const PRE_LAB_SAFETY_DEFAULTS = [
  'Lab gown / coat & closed shoes ready',
  'Safety goggles & disposable gloves packed',
  'Read lab manual & noted chemical/heat hazards',
  'Glassware & apparatus checklist reviewed',
  'Proper waste disposal & cleanup steps noted',
];

export const LAB_REPORT_TEMPLATE_SECTIONS = [
  { key: 'objective', label: 'Objective / Problem' },
  { key: 'hypothesis', label: 'Hypothesis' },
  { key: 'materials', label: 'Apparatus, Reagents & Safety Notes' },
  { key: 'observations', label: 'Data Table & Observations' },
  { key: 'analysis', label: 'Calculations / Discussion' },
  { key: 'conclusion', label: 'Conclusion' },
];

const CAT_LABEL = {
  nm: 'Nonmetal',
  ng: 'Noble Gas',
  am: 'Alkali Metal',
  ae: 'Alkaline Earth',
  mt: 'Metalloid',
  hl: 'Halogen',
  tm: 'Transition Metal',
  pm: 'Post-Transition',
  la: 'Lanthanide',
  ac: 'Actinide',
};

const RAW_ELEMENTS = [
  [1,'H','Hydrogen',1.008,'nm'],[2,'He','Helium',4.0026,'ng'],
  [3,'Li','Lithium',6.94,'am'],[4,'Be','Beryllium',9.0122,'ae'],[5,'B','Boron',10.81,'mt'],[6,'C','Carbon',12.011,'nm'],[7,'N','Nitrogen',14.007,'nm'],[8,'O','Oxygen',15.999,'nm'],[9,'F','Fluorine',18.998,'hl'],[10,'Ne','Neon',20.18,'ng'],
  [11,'Na','Sodium',22.99,'am'],[12,'Mg','Magnesium',24.305,'ae'],[13,'Al','Aluminum',26.982,'pm'],[14,'Si','Silicon',28.085,'mt'],[15,'P','Phosphorus',30.974,'nm'],[16,'S','Sulfur',32.06,'nm'],[17,'Cl','Chlorine',35.45,'hl'],[18,'Ar','Argon',39.948,'ng'],
  [19,'K','Potassium',39.098,'am'],[20,'Ca','Calcium',40.078,'ae'],[21,'Sc','Scandium',44.956,'tm'],[22,'Ti','Titanium',47.867,'tm'],[23,'V','Vanadium',50.942,'tm'],[24,'Cr','Chromium',51.996,'tm'],[25,'Mn','Manganese',54.938,'tm'],[26,'Fe','Iron',55.845,'tm'],[27,'Co','Cobalt',58.933,'tm'],[28,'Ni','Nickel',58.693,'tm'],[29,'Cu','Copper',63.546,'tm'],[30,'Zn','Zinc',65.38,'tm'],[31,'Ga','Gallium',69.723,'pm'],[32,'Ge','Germanium',72.63,'mt'],[33,'As','Arsenic',74.922,'mt'],[34,'Se','Selenium',78.971,'nm'],[35,'Br','Bromine',79.904,'hl'],[36,'Kr','Krypton',83.798,'ng'],
  [37,'Rb','Rubidium',85.468,'am'],[38,'Sr','Strontium',87.62,'ae'],[39,'Y','Yttrium',88.906,'tm'],[40,'Zr','Zirconium',91.224,'tm'],[41,'Nb','Niobium',92.906,'tm'],[42,'Mo','Molybdenum',95.95,'tm'],[43,'Tc','Technetium',98,'tm'],[44,'Ru','Ruthenium',101.07,'tm'],[45,'Rh','Rhodium',102.91,'tm'],[46,'Pd','Palladium',106.42,'tm'],[47,'Ag','Silver',107.87,'tm'],[48,'Cd','Cadmium',112.41,'tm'],[49,'In','Indium',114.82,'pm'],[50,'Sn','Tin',118.71,'pm'],[51,'Sb','Antimony',121.76,'mt'],[52,'Te','Tellurium',127.6,'mt'],[53,'I','Iodine',126.9,'hl'],[54,'Xe','Xenon',131.29,'ng'],
  [55,'Cs','Cesium',132.91,'am'],[56,'Ba','Barium',137.33,'ae'],[57,'La','Lanthanum',138.91,'la'],[58,'Ce','Cerium',140.12,'la'],[59,'Pr','Praseodymium',140.91,'la'],[60,'Nd','Neodymium',144.24,'la'],[61,'Pm','Promethium',145,'la'],[62,'Sm','Samarium',150.36,'la'],[63,'Eu','Europium',151.96,'la'],[64,'Gd','Gadolinium',157.25,'la'],[65,'Tb','Terbium',158.93,'la'],[66,'Dy','Dysprosium',162.5,'la'],[67,'Ho','Holmium',164.93,'la'],[68,'Er','Erbium',167.26,'la'],[69,'Tm','Thulium',168.93,'la'],[70,'Yb','Ytterbium',173.05,'la'],[71,'Lu','Lutetium',174.97,'la'],
  [72,'Hf','Hafnium',178.49,'tm'],[73,'Ta','Tantalum',180.95,'tm'],[74,'W','Tungsten',183.84,'tm'],[75,'Re','Rhenium',186.21,'tm'],[76,'Os','Osmium',190.23,'tm'],[77,'Ir','Iridium',192.22,'tm'],[78,'Pt','Platinum',195.08,'tm'],[79,'Au','Gold',196.97,'tm'],[80,'Hg','Mercury',200.59,'tm'],[81,'Tl','Thallium',204.38,'pm'],[82,'Pb','Lead',207.2,'pm'],[83,'Bi','Bismuth',208.98,'pm'],[84,'Po','Polonium',209,'mt'],[85,'At','Astatine',210,'hl'],[86,'Rn','Radon',222,'ng'],
  [87,'Fr','Francium',223,'am'],[88,'Ra','Radium',226,'ae'],[89,'Ac','Actinium',227,'ac'],[90,'Th','Thorium',232.04,'ac'],[91,'Pa','Protactinium',231.04,'ac'],[92,'U','Uranium',238.03,'ac'],[93,'Np','Neptunium',237,'ac'],[94,'Pu','Plutonium',244,'ac'],[95,'Am','Americium',243,'ac'],[96,'Cm','Curium',247,'ac'],[97,'Bk','Berkelium',247,'ac'],[98,'Cf','Californium',251,'ac'],[99,'Es','Einsteinium',252,'ac'],[100,'Fm','Fermium',257,'ac'],[101,'Md','Mendelevium',258,'ac'],[102,'No','Nobelium',259,'ac'],[103,'Lr','Lawrencium',266,'ac'],
  [104,'Rf','Rutherfordium',267,'tm'],[105,'Db','Dubnium',268,'tm'],[106,'Sg','Seaborgium',269,'tm'],[107,'Bh','Bohrium',270,'tm'],[108,'Hs','Hassium',277,'tm'],[109,'Mt','Meitnerium',278,'tm'],[110,'Ds','Darmstadtium',281,'tm'],[111,'Rg','Roentgenium',282,'tm'],[112,'Cn','Copernicium',285,'tm'],[113,'Nh','Nihonium',286,'pm'],[114,'Fl','Flerovium',289,'pm'],[115,'Mc','Moscovium',290,'pm'],[116,'Lv','Livermorium',293,'pm'],[117,'Ts','Tennessine',294,'hl'],[118,'Og','Oganesson',294,'ng'],
];

export const PERIODIC_ELEMENTS = RAW_ELEMENTS.map(([number, symbol, name, mass, cat]) => ({
  number,
  symbol,
  name,
  mass,
  category: CAT_LABEL[cat] || 'Element',
}));

const ELEMENT_BY_SYMBOL = new Map(PERIODIC_ELEMENTS.map((el) => [el.symbol, el]));

export function branchInfoFor(branchId) {
  return BSED_SCIENCE_BRANCHES.find((b) => b.id === branchId) || BSED_SCIENCE_BRANCHES[0];
}

export function searchPeriodicElements(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [...PERIODIC_ELEMENTS];
  return PERIODIC_ELEMENTS.filter(
    (el) =>
      el.symbol.toLowerCase() === q ||
      el.symbol.toLowerCase().includes(q) ||
      el.name.toLowerCase().includes(q) ||
      String(el.number) === q ||
      el.category.toLowerCase().includes(q),
  );
}

export function calculateMolarMass(rawFormula) {
  const clean = String(rawFormula || '').trim().replace(/\s+/g, '');
  if (!clean) return { ok: false, error: 'Enter a chemical formula like H2SO4 or Ca(OH)2.' };

  const segments = clean.split(/[·.*]/).filter(Boolean);
  const totals = new Map();

  for (const seg of segments) {
    const leadMatch = seg.match(/^(\d+)(.+)$/);
    const segMult = leadMatch ? parseInt(leadMatch[1], 10) : 1;
    const body = leadMatch ? leadMatch[2] : seg;

    const stack = [new Map()];
    let i = 0;
    while (i < body.length) {
      const ch = body[i];
      if (ch === '(' || ch === '[') {
        stack.push(new Map());
        i++;
      } else if (ch === ')' || ch === ']') {
        if (stack.length <= 1) return { ok: false, error: 'Unmatched closing parenthesis in formula.' };
        i++;
        let numStr = '';
        while (i < body.length && /\d/.test(body[i])) {
          numStr += body[i];
          i++;
        }
        const mult = numStr ? parseInt(numStr, 10) : 1;
        const popped = stack.pop();
        const top = stack[stack.length - 1];
        for (const [sym, cnt] of popped.entries()) {
          top.set(sym, (top.get(sym) || 0) + cnt * mult);
        }
      } else if (/[A-Z]/.test(ch)) {
        let sym = ch;
        i++;
        while (i < body.length && /[a-z]/.test(body[i])) {
          sym += body[i];
          i++;
        }
        if (!ELEMENT_BY_SYMBOL.has(sym)) {
          return { ok: false, error: `Unknown element "${sym}". Check capitalization (e.g., Na, Cl, Ca).` };
        }
        let numStr = '';
        while (i < body.length && /\d/.test(body[i])) {
          numStr += body[i];
          i++;
        }
        const cnt = numStr ? parseInt(numStr, 10) : 1;
        const top = stack[stack.length - 1];
        top.set(sym, (top.get(sym) || 0) + cnt);
      } else {
        return { ok: false, error: `Unexpected character "${ch}" in formula.` };
      }
    }

    if (stack.length !== 1) return { ok: false, error: 'Unclosed parenthesis in formula.' };
    for (const [sym, cnt] of stack[0].entries()) {
      totals.set(sym, (totals.get(sym) || 0) + cnt * segMult);
    }
  }

  if (totals.size === 0) return { ok: false, error: 'No valid chemical elements found.' };

  let molarMass = 0;
  const breakdown = [];
  for (const [symbol, count] of totals.entries()) {
    const el = ELEMENT_BY_SYMBOL.get(symbol);
    const subtotal = Number((el.mass * count).toFixed(4));
    molarMass += el.mass * count;
    breakdown.push({ symbol, name: el.name, count, atomicMass: el.mass, subtotal });
  }

  return { ok: true, formula: clean, molarMass: Number(molarMass.toFixed(3)), breakdown };
}

export const SCIENCE_CONSTANTS = [
  { symbol: 'Nₐ', name: "Avogadro's Number", value: '6.022 × 10²³ mol⁻¹', branch: 'chemistry' },
  { symbol: 'R', name: 'Ideal Gas Constant (L·atm)', value: '0.08206 L·atm / (mol·K)', branch: 'chemistry' },
  { symbol: 'R', name: 'Ideal Gas Constant (SI)', value: '8.314 J / (mol·K)', branch: 'chemistry' },
  { symbol: 'STP', name: 'Molar Volume at STP (0 °C, 1 atm)', value: '22.414 L / mol', branch: 'chemistry' },
  { symbol: 'F', name: 'Faraday Constant', value: '96,485 C / mol', branch: 'chemistry' },
  { symbol: 'g', name: 'Standard Gravity (Earth)', value: '9.81 m / s²', branch: 'physics' },
  { symbol: 'c', name: 'Speed of Light in Vacuum', value: '3.00 × 10⁸ m / s', branch: 'physics' },
  { symbol: 'h', name: "Planck's Constant", value: '6.626 × 10⁻³⁴ J·s', branch: 'physics' },
  { symbol: 'G', name: 'Gravitational Constant', value: '6.674 × 10⁻¹¹ N·m² / kg²', branch: 'physics' },
  { symbol: 'e', name: 'Elementary Charge', value: '1.602 × 10⁻¹⁹ C', branch: 'physics' },
  { symbol: 'k_B', name: 'Boltzmann Constant', value: '1.381 × 10⁻²³ J / K', branch: 'physics' },
  { symbol: '1 AU', name: 'Astronomical Unit (Earth–Sun)', value: '1.496 × 10⁸ km', branch: 'earth_space' },
];

export const SCIENCE_UNITS_BY_GROUP = {
  temperature: ['°C', 'K', '°F'],
  pressure: ['atm', 'kPa', 'mmHg', 'Pa'],
  energy: ['J', 'kJ', 'cal', 'kcal'],
  mass: ['mg', 'g', 'kg'],
  volume: ['mL', 'L'],
  length: ['nm', 'μm', 'mm', 'cm', 'm', 'km'],
};

const LINEAR_FACTORS = {
  atm: { group: 'pressure', toBase: 101325 },
  kPa: { group: 'pressure', toBase: 1000 },
  mmHg: { group: 'pressure', toBase: 133.322368 },
  Pa: { group: 'pressure', toBase: 1 },
  J: { group: 'energy', toBase: 1 },
  kJ: { group: 'energy', toBase: 1000 },
  cal: { group: 'energy', toBase: 4.184 },
  kcal: { group: 'energy', toBase: 4184 },
  mg: { group: 'mass', toBase: 0.001 },
  g: { group: 'mass', toBase: 1 },
  kg: { group: 'mass', toBase: 1000 },
  mL: { group: 'volume', toBase: 0.001 },
  L: { group: 'volume', toBase: 1 },
  nm: { group: 'length', toBase: 1e-9 },
  μm: { group: 'length', toBase: 1e-6 },
  mm: { group: 'length', toBase: 1e-3 },
  cm: { group: 'length', toBase: 1e-2 },
  m: { group: 'length', toBase: 1 },
  km: { group: 'length', toBase: 1000 },
};

export function convertScienceUnit(value, fromUnit, toUnit) {
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  if (fromUnit === toUnit) return num;
  if (['°C', 'K', '°F'].includes(fromUnit) && ['°C', 'K', '°F'].includes(toUnit)) {
    const celsius = fromUnit === '°C' ? num : fromUnit === 'K' ? num - 273.15 : ((num - 32) * 5) / 9;
    const out = toUnit === '°C' ? celsius : toUnit === 'K' ? celsius + 273.15 : (celsius * 9) / 5 + 32;
    return Number(out.toFixed(4));
  }
  const f = LINEAR_FACTORS[fromUnit];
  const t = LINEAR_FACTORS[toUnit];
  if (!f || !t || f.group !== t.group) return null;
  return Number(((num * f.toBase) / t.toBase).toPrecision(6));
}
