import express from 'express';
import fetch from 'node-fetch';
import dotenv from 'dotenv';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';

dayjs.extend(utc);
dayjs.extend(timezone);
dotenv.config();

const app = express();
app.use(express.json({ limit: '50mb' }));

const PORT = process.env.PORT || 3000;
const MISTRAL_API_KEY = process.env.MISTRAL_API_KEY;
const API_URL = 'https://api.mistral.ai/v1/chat/completions';

async function getMatchScore(jdText, resumeText) {
    function calculateAccurateScore(result) {
        try {
            const jdSkills = result.scores.skills.jdSkills || [];
            const matchedSkills = jdSkills.filter(skill => skill.Matched).length;
            const totalSkills = jdSkills.length;
            const skillsScore = totalSkills > 0 ? (matchedSkills / totalSkills) * 100 : 0;

            const educationScore = result.scores.qualifications.Matched ? 100 : 0;
            const experienceScore = result.scores.experienceRequired.Matched ? 100 : 0;
            const locationScore = result.scores.jobLocation.Matched ? 100 : 0;

            const overallScore = Math.round(
                (skillsScore * 0.4) + 
                (experienceScore * 0.2) + 
                (educationScore * 0.2) + 
                (locationScore * 0.2)
            );

            result.scores.resumeMatch.MatchedQual = result.scores.qualifications.Matched;
            result.scores.resumeMatch.MatchedExp = result.scores.experienceRequired.Matched;
            result.scores.resumeMatch.MatchedLocation = result.scores.jobLocation.Matched;
            result.scores.resumeMatch.MatchedSkillsPreferred = `${matchedSkills}/${totalSkills}`;
            result.scores.resumeMatch.OverallScore = overallScore.toString();

            result.createdAt = {
                "$date": dayjs().utc().format()
            };

            return result;
        } catch (error) {
            console.error('Error calculating accurate score:', error);
            result.createdAt = {
                "$date": dayjs().utc().format()
            };
            return result;
        }
    }

    const prompt = `
    You are an advanced Indian Applicant Tracking System (ATS) designed to evaluate job applications in the Indian market context.

    TASK: Calculate a comprehensive match score between the provided job description and resume using the following weightings:
    - Skills: 50% weight
    - Experience: 20% weight
    - Education: 20% weight
    - Location: 10% weight

    EVALUATION INSTRUCTIONS:
    1. Extract all skills from both JD and resume
    2. Match skills exactly (case-insensitive) and similar skills
    3. Extract education qualifications (B.Tech, M.Tech, B.Com, etc.)
    4. Extract experience requirements and candidate experience
    5. Extract location information
    6. Calculate overall score: (skills_score * 0.5) + (experience_score * 0.2) + (education_score * 0.2) + (location_score * 0.1)

    SCORING:
    - Skills: Count matched skills / total JD skills * 100
    - Experience: 100 if candidate meets requirement, 0 if not
    - Education: 100 if degree matches or exceeds requirement, 0 if not
    - Location: 100 if locations match or candidate willing to relocate, 0 if not

    Return ONLY a JSON object with this exact structure:
    {
        "scores": {
            "qualifications": {
                "degreeJD": "extracted degree from JD",
                "degreeResume": "extracted degree from resume",
                "Matched": boolean,
            },
            "experienceRequired": {
                "YearsExperienceJD": "extracted experience requirement",
                "YearsExperienceResume": "extracted candidate experience",
                "Matched": boolean,
            },
            "jobLocation": {
                "LocationJD": "extracted location from JD",
                "LocationResume": "extracted location from resume",
                "Matched": boolean,
            },
            "skills": {
                "jdSkills": [
                    {
                        "skill": "skill name",
                        "Matched": boolean
                    }
                ],
                "resumeSkills": ["list of all resume skills"]
            },
            "resumeMatch": {
                "MatchedQual": boolean,
                "MatchedExp": boolean,
                "MatchedLocation": boolean,
                "MatchedSkillsPreferred": "matched_count/total_jd_skills",
                "MatchedSkillsRequired": "matched_required_count/total_required_skills",
                "OverallScore": "calculated total score (0-100)"
            }
        }
    }

    Job Description:
    ${jdText}
    
    Resume:
    ${resumeText}
    `;

    try {
        const response = await fetch(API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${MISTRAL_API_KEY}`
            },
            body: JSON.stringify({
                model: 'mistral-small',
                messages: [{ role: 'user', content: prompt }],
                response_format: { type: "json_object" },
                temperature: 0.2
            })
        });

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(`Mistral API error: ${response.status} - ${errorData.error?.message || response.statusText}`);
        }

        const data = await response.json();
        const result = JSON.parse(data.choices[0].message.content);
        
        const processedResult = calculateAccurateScore(result);
        
        return {
            status: 200,
            ...processedResult
        };
    } catch (error) {
        console.error('Error getting match score:', error);
        return {
            status: 500,
            error: 'Failed to generate match score',
            scores: {
                qualifications: {
                    degreeJD: "Not found",
                    degreeResume: "Not found",
                    Matched: false
                },
                experienceRequired: {
                    YearsExperienceJD: "Not found",
                    YearsExperienceResume: "Not found",
                    Matched: false
                },
                jobLocation: {
                    LocationJD: "Not found",
                    LocationResume: "Not found",
                    Matched: false
                },
                skills: {
                    jdSkills: [],
                    resumeSkills: []
                },
                resumeMatch: {
                    MatchedQual: false,
                    MatchedExp: false,
                    MatchedLocation: false,
                    MatchedSkillsPreferred: "0/0",
                    MatchedSkillsRequired: "0/0",
                    OverallScore: "0"
                }
            },
            createdAt: {
                "$date": dayjs().utc().format()
            }
        };
    }
}

app.post('/matchscore', async (req, res) => {
    const { jdText, resumeText } = req.body;
    
    if (!jdText || !resumeText) {
        return res.status(400).json({ error: 'Missing JD or Resume text' });
    }

    try {
        const result = await getMatchScore(jdText, resumeText);
        res.json(result);
    } catch (error) {
        console.error('API Error:', error);
        res.status(500).json({ 
            error: 'Internal server error',
            createdAt: {
                "$date": dayjs().utc().format()
            }
        });
    }
});

app.get('/health', (req, res) => {
    res.json({ 
        status: 'OK', 
        message: 'ATS Match Score API is running',
        timestamp: dayjs().utc().format()
    });
});

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
