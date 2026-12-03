// =====================================================================
//  LEARN&SHARE (SkillSwap) — SERVER  (index.js)
// =====================================================================
//  File map (top to bottom):
//    1) Imports + app setup
//    2) normalizeEmail                 (cleans the email sent by the page)
//    3) Classes for the My Profile page (HttpError, Validator, Service)
//    4) run(): database + all routes
// =====================================================================

const express = require('express');
const cors = require('cors');
const dotenv = require('dotenv');
const { MongoClient, ServerApiVersion } = require('mongodb');

dotenv.config();

const app = express();
const port = process.env.PORT || 5000;

// Middleware
app.use(cors());
app.use(express.json());

const user = encodeURIComponent(process.env.DB_USER);
const pass = encodeURIComponent(process.env.DB_PASS);

const uri = `mongodb://${user}:${pass}@ac-5eoqwev-shard-00-00.qhpvflf.mongodb.net:27017,ac-5eoqwev-shard-00-01.qhpvflf.mongodb.net:27017,ac-5eoqwev-shard-00-02.qhpvflf.mongodb.net:27017/?ssl=true&replicaSet=atlas-5sgnbr-shard-0&authSource=admin`;

const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  },
});

// =====================================================================
//  2) WHO IS ASKING?  (no tokens)
// =====================================================================
//  The React page sends the logged-in student's email in the URL, for
//  example:  GET /profile/student@gmail.edu   (same style as GET /users/:email)
//  normalizeEmail cleans it (trim + lowercase) so it matches the email
//  saved in the database. It gives back null when the email looks wrong.
//
//  NOTE: without a login token the server trusts the email it receives.
//  That is fine for local development and demos. Before a real launch,
//  add a token check in front of these routes.
// =====================================================================
const normalizeEmail = (value) => {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.includes('@') ? email : null;
};

// =====================================================================
//  3) MY PROFILE PAGE — CLASSES
// =====================================================================
//  OOP / SOLID used here:
//    - HttpError        : inheritance (a special kind of Error with a status)
//    - ProfileValidator : ONLY checks and cleans data (single job)
//    - ProfileService   : ONLY talks to the database (single job)
//    - Routes (in run)  : ONLY receive the request and send the answer
// =====================================================================

// A normal Error that also remembers an HTTP status number
// (400 = bad data, 401 = not logged in, 404 = not found, 409 = conflict)
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Checks what the browser sent and cleans it.
// We NEVER trust the browser, so only allowed fields get through.
// (Nobody can sneak in "role" or "credits" through the profile page.)
class ProfileValidator {
  static GENDERS = ['male', 'female'];

  // Must match the list in MyProfile.jsx
  static EDU_LEVELS = ['SSC / Dakhil', 'HSC / Alim', 'Diploma', 'Bachelor / Honours', 'Masters'];

  static MAX_EDUCATION = 6;
  static MAX_CREDIT_REQUEST = 50; // most credits one request can ask for

  // Turns anything into a trimmed string ("" if it is not text)
  static cleanText(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  static MAX_SKILLS = 12; // per list (teach / learn)
  static MAX_SKILL_LENGTH = 30;

  // Cleans a list of skill names: trims, removes empty and duplicate ones
  static cleanSkills(list, label, errors) {
    const raw = Array.isArray(list) ? list : [];
    const seen = new Set();
    const result = [];

    for (const item of raw) {
      const skill = ProfileValidator.cleanText(item);
      if (!skill) continue;
      if (skill.length > ProfileValidator.MAX_SKILL_LENGTH) {
        errors.push(`${label}: "${skill.slice(0, 12)}..." is too long (max ${ProfileValidator.MAX_SKILL_LENGTH} characters).`);
        continue;
      }
      const key = skill.toLowerCase();
      if (seen.has(key)) continue; // same skill twice -> keep one
      seen.add(key);
      result.push(skill);
    }

    if (result.length > ProfileValidator.MAX_SKILLS) {
      errors.push(`${label}: you can add at most ${ProfileValidator.MAX_SKILLS} skills.`);
    }
    return result.slice(0, ProfileValidator.MAX_SKILLS);
  }

  // A link is optional, but if it exists it must start with http:// or https://
  static cleanLink(value, label, errors) {
    const link = ProfileValidator.cleanText(value);
    if (!link) return '';
    if (link.length > 200 || !/^https?:\/\/\S+$/i.test(link)) {
      errors.push(`${label} link must start with http:// or https://`);
      return '';
    }
    return link;
  }

  // ---- Profile data ----
  static validateProfile(body = {}) {
    const errors = [];
    const thisYear = new Date().getFullYear();

    const bio = ProfileValidator.cleanText(body?.bio);
    const university = ProfileValidator.cleanText(body?.university);
    const department = ProfileValidator.cleanText(body?.department);
    const gender = ProfileValidator.cleanText(body?.gender);
    const headline = ProfileValidator.cleanText(body?.headline);
    const location = ProfileValidator.cleanText(body?.location);

    if (headline.length > 80) errors.push('Headline can be at most 80 characters.');
    if (location.length > 80) errors.push('Location can be at most 80 characters.');
    if (bio.length > 500) errors.push('Bio can be at most 500 characters.');
    if (university.length > 100) errors.push('University name is too long.');
    if (department.length > 100) errors.push('Department name is too long.');
    if (gender !== '' && !ProfileValidator.GENDERS.includes(gender)) {
      errors.push('Gender must be male or female.');
    }

    // Skills: what I can teach / what I want to learn
    const skillsToTeach = ProfileValidator.cleanSkills(body?.skillsToTeach, 'Skills I can teach', errors);
    const skillsToLearn = ProfileValidator.cleanSkills(body?.skillsToLearn, 'Skills I want to learn', errors);

    // Social links (all optional)
    const links = {
      github: ProfileValidator.cleanLink(body?.links?.github, 'GitHub', errors),
      linkedin: ProfileValidator.cleanLink(body?.links?.linkedin, 'LinkedIn', errors),
      portfolio: ProfileValidator.cleanLink(body?.links?.portfolio, 'Portfolio', errors),
    };

    // Education list
    const rawList = Array.isArray(body?.education) ? body.education : [];
    if (rawList.length > ProfileValidator.MAX_EDUCATION) {
      errors.push(`You can add at most ${ProfileValidator.MAX_EDUCATION} education entries.`);
    }

    const education = rawList.slice(0, ProfileValidator.MAX_EDUCATION).map((item, index) => {
      const label = `Education #${index + 1}`;
      const level = ProfileValidator.cleanText(item?.level);
      const institute = ProfileValidator.cleanText(item?.institute);
      const board = ProfileValidator.cleanText(item?.board).slice(0, 40);
      const group = ProfileValidator.cleanText(item?.group).slice(0, 40);

      if (!ProfileValidator.EDU_LEVELS.includes(level)) errors.push(`${label}: choose a valid level.`);
      if (!institute) errors.push(`${label}: institute name is required.`);
      if (institute.length > 120) errors.push(`${label}: institute name is too long.`);

      // GPA is optional. Bangladesh GPA is out of 5.
      let gpa = '';
      if (item?.gpa !== '' && item?.gpa != null) {
        gpa = Number(item.gpa);
        if (Number.isNaN(gpa) || gpa < 0 || gpa > 5) {
          errors.push(`${label}: GPA must be between 0 and 5.`);
          gpa = '';
        }
      }

      // Passing year is optional
      let passingYear = '';
      if (item?.passingYear !== '' && item?.passingYear != null) {
        passingYear = Number(item.passingYear);
        if (!Number.isInteger(passingYear) || passingYear < 1980 || passingYear > thisYear + 6) {
          errors.push(`${label}: passing year looks wrong.`);
          passingYear = '';
        }
      }

      return { level, institute, board, group, gpa, passingYear };
    });

    return {
      errors,
      data: {
        headline,
        bio,
        university,
        department,
        location,
        gender,
        skillsToTeach,
        skillsToLearn,
        links,
        education,
      },
    };
  }

  // ---- Credit request data ----
  static validateCreditRequest(body = {}) {
    const errors = [];
    const amount = Number(body?.amount);
    const reason = ProfileValidator.cleanText(body?.reason);

    if (!Number.isInteger(amount) || amount < 1 || amount > ProfileValidator.MAX_CREDIT_REQUEST) {
      errors.push(`Amount must be a whole number from 1 to ${ProfileValidator.MAX_CREDIT_REQUEST}.`);
    }
    if (reason.length > 200) errors.push('Reason can be at most 200 characters.');

    return { errors, data: { amount, reason } };
  }
}

// All database work for the profile page.
// The collections are given from outside (we do not create them here),
// so this class is easy to reuse and easy to test.
class ProfileService {
  constructor(usersCollection, creditRequestsCollection) {
    this.users = usersCollection;
    this.creditRequests = creditRequestsCollection;
  }

  // Get one user by email (throws a clear error if something is wrong)
  async getProfile(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const found = await this.users.findOne({ email });
    if (!found) throw new HttpError(404, 'User not found.');
    return found;
  }

  // Save bio, university, department, picture choice and education
  async updateProfile(email, body) {
    await this.getProfile(email); // makes sure the user really exists

    const { errors, data } = ProfileValidator.validateProfile(body);
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    await this.users.updateOne({ email }, { $set: { ...data, profileUpdatedAt: new Date() } });
    return this.getProfile(email);
  }

  // "Delete" = empty the profile details. The account, role and credits stay.
  async clearProfile(email) {
    await this.getProfile(email);

    await this.users.updateOne(
      { email },
      {
        $set: {
          headline: '',
          bio: '',
          university: '',
          department: '',
          location: '',
          gender: '',
          skillsToTeach: [],
          skillsToLearn: [],
          links: { github: '', linkedin: '', portfolio: '' },
          education: [],
          profileUpdatedAt: new Date(),
        },
      }
    );
    return this.getProfile(email);
  }

  // Student asks the admin for credits
  async requestCredits(email, body) {
    const found = await this.getProfile(email);

    const { errors, data } = ProfileValidator.validateCreditRequest(body);
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    // Only ONE pending request at a time
    const alreadyPending = await this.creditRequests.findOne({ email, status: 'pending' });
    if (alreadyPending) {
      throw new HttpError(409, 'You already have a pending credit request.');
    }

    const newRequest = {
      email,
      name: found?.name ?? '',
      amount: data.amount,
      reason: data.reason,
      status: 'pending',
      createdAt: new Date(),
    };

    const result = await this.creditRequests.insertOne(newRequest);
    return { ...newRequest, _id: result.insertedId };
  }

  // The latest 10 requests of this student
  async listMyCreditRequests(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    return this.creditRequests.find({ email }).sort({ createdAt: -1 }).limit(10).toArray();
  }
}

// =====================================================================
//  4) run(): DATABASE + ROUTES
// =====================================================================
async function run() {
  try {
    await client.connect();

    // ---------- Database & Collections ----------
    const db = client.db('learn_and_share_user');
    const usersCollection = db.collection('users');
    const creditRequestsCollection = db.collection('creditRequests'); // NEW

    // =================================================================
    //  USERS (your existing routes — unchanged)
    // =================================================================

    // Create or update user profile after registration
    app.post('/users', async (req, res) => {
      try {
        const { name, email, created_at, last_login } = req.body;

        // Validate email
        if (!email || typeof email !== 'string') {
          return res.status(400).json({ message: 'Email is required' });
        }

        const normalizedEmail = email.trim().toLowerCase();

        // Check existing user
        const existingUser = await usersCollection.findOne({ email: normalizedEmail });

        if (existingUser) {
          await usersCollection.updateOne(
            { email: normalizedEmail },
            { $set: { last_login: last_login || new Date().toISOString() } }
          );

          return res.status(200).json({
            message: 'User already exists',
            user: existingUser,
          });
        }

        // Create new user
        const newUser = {
          name: (name || '').trim(),
          email: normalizedEmail,

          // Always assign the default role from backend
          role: 'user',

          // Initial registration credits
          credits: 20,

          status: 'active',

          created_at: created_at || new Date().toISOString(),

          last_login: last_login || new Date().toISOString(),
        };

        // Save user to MongoDB
        const result = await usersCollection.insertOne(newUser);

        return res.status(201).json({
          success: true,
          message: 'User created successfully',
          insertedId: result.insertedId,
          user: { _id: result.insertedId, ...newUser },
        });
      } catch (error) {
        console.error('Error in POST /users:', error);

        return res.status(500).json({
          success: false,
          message: 'Failed to save user',
        });
      }
    });

    // Fetch a single user by email
    app.get('/users/:email', async (req, res) => {
      try {
        const email = decodeURIComponent(req.params.email).trim().toLowerCase();

        if (!email) {
          return res.status(400).json({ message: 'Email is required' });
        }

        const userDoc = await usersCollection.findOne({ email });

        if (!userDoc) {
          return res.status(404).json({ message: 'User not found' });
        }

        return res.status(200).json(userDoc);
      } catch (err) {
        console.error('Error in GET /users/:email:', err);
        return res.status(500).json({ message: 'Failed to fetch user' });
      }
    });

    // =================================================================
    //  MY PROFILE PAGE (NEW)
    // =================================================================

    // One service object used by every route below
    const profileService = new ProfileService(usersCollection, creditRequestsCollection);

    // The student's email: from the URL (/profile/:email) or, for POST, from the body
    const getEmail = (req) => normalizeEmail(req?.params?.email ?? req?.body?.email);

    // Sends a clean error answer for every profile route
    const sendError = (res, error) => {
      const status = error?.status ?? 500;
      const message = error?.status ? error.message : 'Server error. Please try again.';
      if (!error?.status) console.error('Profile route error:', error);
      res.status(status).send({ message });
    };

    // GET /profile/:email  -> my profile (includes credits)
    app.get('/profile/:email', async (req, res) => {
      try {
        res.send(await profileService.getProfile(getEmail(req)));
      } catch (error) {
        sendError(res, error);
      }
    });

    // PUT /profile/:email  -> save bio, university, department, picture, education
    app.put('/profile/:email', async (req, res) => {
      try {
        res.send(await profileService.updateProfile(getEmail(req), req?.body));
      } catch (error) {
        sendError(res, error);
      }
    });

    // DELETE /profile/:email  -> clear my profile details (account stays)
    app.delete('/profile/:email', async (req, res) => {
      try {
        res.send(await profileService.clearProfile(getEmail(req)));
      } catch (error) {
        sendError(res, error);
      }
    });

    // POST /credit-requests  -> ask the admin for credits (email is in the body)
    app.post('/credit-requests', async (req, res) => {
      try {
        const created = await profileService.requestCredits(getEmail(req), req?.body);
        res.status(201).send(created);
      } catch (error) {
        sendError(res, error);
      }
    });

    // GET /credit-requests/my/:email  -> my latest credit requests
    app.get('/credit-requests/my/:email', async (req, res) => {
      try {
        res.send(await profileService.listMyCreditRequests(getEmail(req)));
      } catch (error) {
        sendError(res, error);
      }
    });
    // =====================================================================
//  LEARN&SHARE — MY AVAILABILITY PAGE  (BACKEND, copy-paste only)
// =====================================================================
//  Paste in 2 places:
//    PART A -> classes: ABOVE run()   (next to your ProfileValidator code)
//    PART B -> routes : INSIDE run(), right AFTER your profile routes
//
//  This code re-uses things you already have from the profile page:
//    - usersCollection, HttpError
//    - getEmail and sendError (defined inside run() in the profile routes)
//
//  HOW IT IS SAVED (inside the student's document in "users"):
//    availability: {
//      teach: { sat: [ { start: "18:00", end: "20:00" } ], sun: [], mon: [], tue: [], wed: [], thu: [], fri: [] },
//      learn: { ...same shape... },
//      sessionLength: 60,        // preferred minutes per session
//      mode: "Online",           // Online | In-person | Both
//      note: "Prefer evenings",  // optional message
//      timezone: "Asia/Dhaka",
//      updatedAt: Date
//    }
//    teach = times I can GIVE tuition   |   learn = times I can TAKE tuition
//    Times are 24-hour "HH:MM" text (easy to sort and compare).
//
//  OOP / SOLID used here:
//    - AvailabilityValidator : ONLY checks and cleans data (single job)
//    - AvailabilityService   : ONLY talks to the database (single job)
//    - Routes                : ONLY receive the request and send the answer
// =====================================================================


// =====================================================================
//  PART A — CLASSES  (above run())
// =====================================================================

// ---------------------------------------------------------------------
// AvailabilityValidator: checks what the browser sent and cleans it
// ---------------------------------------------------------------------
class AvailabilityValidator {
  // Bangladesh week: Saturday first
  static DAYS = ['sat', 'sun', 'mon', 'tue', 'wed', 'thu', 'fri'];
  static DAY_NAMES = {
    sat: 'Saturday', sun: 'Sunday', mon: 'Monday', tue: 'Tuesday',
    wed: 'Wednesday', thu: 'Thursday', fri: 'Friday',
  };
  static SIDES = { teach: 'Giving tuition', learn: 'Taking tuition' };

  // Must match the lists in MyAvailability.jsx
  static SESSION_LENGTHS = [30, 45, 60, 90, 120];
  static MODES = ['Online', 'In-person', 'Both'];

  static MAX_SLOTS_PER_DAY = 4;
  static MIN_MINUTES = 30;   // shortest time window
  static EARLIEST = 5 * 60;  // 05:00
  static LATEST = 23 * 60 + 59; // 23:59
  static MAX_NOTE = 200;

  // "18:30" -> 1110 (minutes since midnight). Returns null if the text is not a time.
  static toMinutes(value) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof value === 'string' ? value.trim() : '');
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  }

  // Checks ONE side (teach or learn): 7 days, each with a list of time windows
  static cleanSide(sideKey, input, errors) {
    const label = AvailabilityValidator.SIDES[sideKey];
    const result = {};

    for (const day of AvailabilityValidator.DAYS) {
      const dayName = AvailabilityValidator.DAY_NAMES[day];
      const raw = Array.isArray(input?.[day]) ? input[day] : [];

      if (raw.length > AvailabilityValidator.MAX_SLOTS_PER_DAY) {
        errors.push(`${label} - ${dayName}: at most ${AvailabilityValidator.MAX_SLOTS_PER_DAY} time windows per day.`);
      }

      // 1) Check every window on its own
      const slots = [];
      for (const item of raw.slice(0, AvailabilityValidator.MAX_SLOTS_PER_DAY)) {
        const start = AvailabilityValidator.toMinutes(item?.start);
        const end = AvailabilityValidator.toMinutes(item?.end);

        if (start === null || end === null) {
          errors.push(`${label} - ${dayName}: time must look like 18:30.`);
          continue;
        }
        if (start < AvailabilityValidator.EARLIEST || end > AvailabilityValidator.LATEST) {
          errors.push(`${label} - ${dayName}: times must be between 5:00 AM and 11:59 PM.`);
          continue;
        }
        if (end - start < AvailabilityValidator.MIN_MINUTES) {
          errors.push(`${label} - ${dayName}: each window must be at least ${AvailabilityValidator.MIN_MINUTES} minutes.`);
          continue;
        }
        slots.push({ start: item.start.trim(), end: item.end.trim(), s: start, e: end });
      }

      // 2) Sort by start time and make sure windows do not overlap
      slots.sort((a, b) => a.s - b.s);
      for (let i = 1; i < slots.length; i += 1) {
        if (slots[i].s < slots[i - 1].e) {
          errors.push(`${label} - ${dayName}: time windows overlap.`);
          break;
        }
      }

      result[day] = slots.map(({ start, end }) => ({ start, end }));
    }
    return result;
  }

  // Checks the whole form
  static validate(body = {}) {
    const errors = [];

    const teach = AvailabilityValidator.cleanSide('teach', body?.teach, errors);
    const learn = AvailabilityValidator.cleanSide('learn', body?.learn, errors);

    const sessionLength = Number(body?.sessionLength ?? 60);
    if (!AvailabilityValidator.SESSION_LENGTHS.includes(sessionLength)) {
      errors.push(`Session length must be one of: ${AvailabilityValidator.SESSION_LENGTHS.join(', ')} minutes.`);
    }

    const mode = typeof body?.mode === 'string' && body.mode.trim() ? body.mode.trim() : 'Online';
    if (!AvailabilityValidator.MODES.includes(mode)) errors.push('Mode must be Online, In-person or Both.');

    const note = typeof body?.note === 'string' ? body.note.trim() : '';
    if (note.length > AvailabilityValidator.MAX_NOTE) {
      errors.push(`Note can be at most ${AvailabilityValidator.MAX_NOTE} characters.`);
    }

    return { errors, data: { teach, learn, sessionLength, mode, note, timezone: 'Asia/Dhaka' } };
  }
}

// ---------------------------------------------------------------------
// AvailabilityService: all database work for the availability page
// ---------------------------------------------------------------------
class AvailabilityService {
  constructor(usersCollection) {
    this.users = usersCollection;
  }

  // 7 empty days: { sat: [], sun: [], ... }
  static emptyDays() {
    return Object.fromEntries(AvailabilityValidator.DAYS.map((day) => [day, []]));
  }

  // Always gives back a COMPLETE object, even for users who never saved anything
  normalize(stored) {
    const side = (input) =>
      Object.fromEntries(
        AvailabilityValidator.DAYS.map((day) => [day, Array.isArray(input?.[day]) ? input[day] : []])
      );

    return {
      teach: side(stored?.teach),
      learn: side(stored?.learn),
      sessionLength: AvailabilityValidator.SESSION_LENGTHS.includes(Number(stored?.sessionLength))
        ? Number(stored.sessionLength)
        : 60,
      mode: AvailabilityValidator.MODES.includes(stored?.mode) ? stored.mode : 'Online',
      note: typeof stored?.note === 'string' ? stored.note : '',
      timezone: 'Asia/Dhaka',
      updatedAt: stored?.updatedAt ?? null,
    };
  }

  async getUser(email) {
    if (!email) throw new HttpError(400, 'A valid email is required.');
    const user = await this.users.findOne({ email });
    if (!user) throw new HttpError(404, 'User not found.');
    return user;
  }

  // GET
  async getAvailability(email) {
    const user = await this.getUser(email);
    return this.normalize(user?.availability);
  }

  // PUT: replaces the whole availability with the cleaned data
  async saveAvailability(email, body) {
    await this.getUser(email); // makes sure the user really exists

    const { errors, data } = AvailabilityValidator.validate(body);
    if (errors.length > 0) throw new HttpError(400, errors.join(' '));

    const availability = { ...data, updatedAt: new Date() };
    await this.users.updateOne({ email }, { $set: { availability } });
    return this.normalize(availability);
  }

  // DELETE: back to "nothing set"
  async resetAvailability(email) {
    await this.getUser(email);

    const availability = {
      teach: AvailabilityService.emptyDays(),
      learn: AvailabilityService.emptyDays(),
      sessionLength: 60,
      mode: 'Online',
      note: '',
      timezone: 'Asia/Dhaka',
      updatedAt: new Date(),
    };
    await this.users.updateOne({ email }, { $set: { availability } });
    return this.normalize(availability);
  }
}


// =====================================================================
//  PART B — ROUTES  (inside run(), right after your profile routes)
// =====================================================================
const availabilityService = new AvailabilityService(usersCollection);

// GET /availability/:email  -> my availability (always a complete object)
app.get('/availability/:email', async (req, res) => {
  try {
    res.send(await availabilityService.getAvailability(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});

// PUT /availability/:email  -> save my availability
app.put('/availability/:email', async (req, res) => {
  try {
    res.send(await availabilityService.saveAvailability(getEmail(req), req?.body));
  } catch (error) {
    sendError(res, error);
  }
});

// DELETE /availability/:email  -> clear everything
app.delete('/availability/:email', async (req, res) => {
  try {
    res.send(await availabilityService.resetAvailability(getEmail(req)));
  } catch (error) {
    sendError(res, error);
  }
});

    // =================================================================
    //  SERVER START
    // =================================================================
    await client.db('admin').command({ ping: 1 });
    console.log('You successfully connected to MongoDB!');

    app.get('/', (req, res) => {
      res.send('Skill Server is running');
    });

    app.listen(port, () => {
      console.log(`Server is listening on port ${port}`);
    });
  } catch (err) {
    console.error('MongoDB connection failed:', err);
  } finally {
    // await client.close();
  }
}

run().catch(console.dir);