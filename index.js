
import express from 'express'
import cors from 'cors'
import path from 'path'
import fs from 'fs/promises'
import { fileURLToPath } from 'url'
import 'dotenv/config';

import multer from 'multer';
import { randomUUID } from 'crypto';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';

const s3 = new S3Client({
    region: process.env.AWS_REGION || 'ap-southeast-1'
});

const S3_BUCKET = process.env.AWS_S3_BUCKET;

const app = express()
const port = process.env.PORT || 3000

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const PRODUCTS_FILE = path.join(__dirname, 'data', 'products.json')

// Middleware
const allowedOrigins = [
    'http://localhost:5173',
    'http://localhost:5174',
    'http://localhost:5175',
    'http://192.168.1.15:5175',
    'http://localhost:8080',

    process.env.FRONTEND_URL,
    process.env.ADMIN_URL,
]

app.use(cors({
    origin(origin, callback) {
        // Allow requests without an Origin header, such as local tools.
        if (!origin || allowedOrigins.includes(origin)) {
            return callback(null, true)
        }

        return callback(new Error('Origin not allowed by CORS'))
    }
}))

app.use(express.json({ limit: '10mb' }))

// ----------------------------------------
// S3 IMAGE UPLOAD CONFIGURATION
// ----------------------------------------

const upload = multer({
    storage: multer.memoryStorage(),

    limits: {
        fileSize: 10 * 1024 * 1024 // 10 MB
    },

    fileFilter(req, file, callback) {
        const allowedTypes = {
            'image/jpeg': '.jpg',
            'image/png': '.png',
            'image/webp': '.webp'
        };

        if (!allowedTypes[file.mimetype]) {
            return callback(
                new Error('Only JPG, PNG and WEBP images are allowed.')
            );
        }

        callback(null, true);
    }
});

// Serve existing public assets
app.use(express.static(path.join(__dirname, 'public')))


// ----------------------------------------
// JSON FILE HELPERS
// ----------------------------------------

async function readProducts() {
    try {
        const data = await fs.readFile(PRODUCTS_FILE, 'utf-8')
        const products = JSON.parse(data)

        if (!Array.isArray(products)) {
            throw new Error('products.json must contain a JSON array')
        }

        return products
    } catch (error) {
        if (error.code === 'ENOENT') {
            await fs.mkdir(path.dirname(PRODUCTS_FILE), {
                recursive: true
            })

            await fs.writeFile(
                PRODUCTS_FILE,
                '[]',
                'utf-8'
            )

            return []
        }

        throw error
    }
}

async function writeProducts(products) {
    await fs.mkdir(path.dirname(PRODUCTS_FILE), {
        recursive: true
    })

    await fs.writeFile(
        PRODUCTS_FILE,
        JSON.stringify(products, null, 4),
        'utf-8'
    )
}


// ----------------------------------------
// PRODUCT VALIDATION
// ----------------------------------------

function validateProduct(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return 'Invalid product data.'
    }

    if (typeof data.title !== 'string' || !data.title.trim()) {
        return 'Product title is required.'
    }

    if (typeof data.category !== 'boolean') {
        return 'Category must be true (Adults) or false (Kids).'
    }

    if (
        data.price === undefined ||
        !Number.isFinite(Number(data.price)) ||
        Number(data.price) < 0
    ) {
        return 'A valid non-negative price is required.'
    }

    if (typeof data.description !== 'string') {
        return 'Description must be a string.'
    }

    if (typeof data.thumbnail !== 'string' || !data.thumbnail.trim()) {
        return 'Thumbnail URL is required.'
    }

    if (
        !Array.isArray(data.images) ||
        data.images.length !== 4 ||
        data.images.some(image => typeof image !== 'string' || !image.trim())
    ) {
        return 'Exactly four product image URLs are required.'
    }

    if (
        !Array.isArray(data.instruction) ||
        data.instruction.some(id =>
            !Number.isInteger(id) || id < 1 || id > 5
        )
    ) {
        return 'Care instructions must be an array of IDs from 1 to 5.'
    }

    if (!Array.isArray(data.size)) {
        return 'Size information must be an array.'
    }

    for (const size of data.size) {
        if (
            !size ||
            typeof size.name !== 'string' ||
            !Number.isFinite(Number(size.length)) ||
            !Number.isFinite(Number(size.sleeveLength)) ||
            !Number.isFinite(Number(size.width))
        ) {
            return 'Each size needs a name, length, sleeve length, and width.'
        }
    }

    return null
}

function createProductData(data, id) {
    return {
        id,
        title: data.title.trim(),
        category: data.category,
        description: data.description.trim(),
        thumbnail: data.thumbnail.trim(),
        images: data.images.map(image => image.trim()),
        price: Number(data.price),
        instruction: [...new Set(data.instruction)],
        size: data.size.map(size => ({
            name: size.name.trim(),
            length: Number(size.length),
            sleeveLength: Number(size.sleeveLength),
            width: Number(size.width)
        }))
    }
}


// ----------------------------------------
// GET ALL PRODUCTS
// ----------------------------------------

app.get('/products', async (req, res) => {
    try {
        const products = await readProducts()
        res.json(products)
    } catch (error) {
        console.error('Error reading products:', error)
        res.status(500).json({
            message: 'Unable to read products.'
        })
    }
})


// ----------------------------------------
// GET PRODUCT BY ID
// ----------------------------------------

app.get('/products/:id', async (req, res) => {
    try {
        const products = await readProducts()

        const product = products.find(
            item => item.id === Number(req.params.id)
        )

        if (!product) {
            return res.status(404).json({
                message: 'Product not found.'
            })
        }

        res.json(product)
    } catch (error) {
        console.error('Error retrieving product:', error)

        res.status(500).json({
            message: 'Unable to retrieve product.'
        })
    }
})


// ----------------------------------------
// ADD PRODUCT
// ----------------------------------------

app.post('/products', async (req, res) => {
    try {
        const validationError = validateProduct(req.body)

        if (validationError) {
            return res.status(400).json({
                message: validationError
            })
        }

        const products = await readProducts()

        const newId = products.length > 0
            ? Math.max(...products.map(product => Number(product.id) || 0)) + 1
            : 1

        const newProduct = createProductData(req.body, newId)

        products.push(newProduct)

        await writeProducts(products)

        res.status(201).json({
            message: 'Product added successfully.',
            product: newProduct
        })
    } catch (error) {
        console.error('Error adding product:', error)

        res.status(500).json({
            message: 'Unable to add product.'
        })
    }
})


// ----------------------------------------
// UPDATE PRODUCT
// ----------------------------------------

app.put('/products/:id', async (req, res) => {
    try {
        const productId = Number(req.params.id)

        if (!Number.isInteger(productId) || productId < 1) {
            return res.status(400).json({
                message: 'Invalid product ID.'
            })
        }

        const validationError = validateProduct(req.body)

        if (validationError) {
            return res.status(400).json({
                message: validationError
            })
        }

        const products = await readProducts()

        const productIndex = products.findIndex(
            product => product.id === productId
        )

        if (productIndex === -1) {
            return res.status(404).json({
                message: 'Product not found.'
            })
        }

        const updatedProduct = createProductData(req.body, productId)

        products[productIndex] = updatedProduct

        await writeProducts(products)

        res.json({
            message: 'Product updated successfully.',
            product: updatedProduct
        })
    } catch (error) {
        console.error('Error updating product:', error)

        res.status(500).json({
            message: 'Unable to update product.'
        })
    }
})


// ----------------------------------------
// DELETE PRODUCT
// ----------------------------------------

app.delete('/products/:id', async (req, res) => {
    try {
        const productId = Number(req.params.id)

        const products = await readProducts()

        const productIndex = products.findIndex(
            product => product.id === productId
        )

        if (productIndex === -1) {
            return res.status(404).json({
                message: 'Product not found.'
            })
        }

        const deletedProduct = products[productIndex]

        products.splice(productIndex, 1)

        await writeProducts(products)

        res.json({
            message: 'Product deleted successfully.',
            product: deletedProduct
        })
    } catch (error) {
        console.error('Error deleting product:', error)

        res.status(500).json({
            message: 'Unable to delete product.'
        })
    }
})

// ----------------------------------------
// UPLOAD IMAGE TO S3
// ----------------------------------------

app.post('/upload', upload.single('image'), async (req, res) => {
    console.log('UPLOAD ROUTE REACHED');
    console.log('Request file:', req.file);
    console.log('Request body:', req.body);

    try {
        if (!req.file) {
            return res.status(400).json({
                message: 'No image was provided.'
            });
        }

        console.log('File received:', req.file.originalname);
        console.log('MIME type:', req.file.mimetype);
        console.log('File size:', req.file.size);

        if (!S3_BUCKET) {
            return res.status(500).json({
                message: 'S3 bucket configuration is missing.'
            });
        }

        const extensions = {
            'image/jpeg': '.jpg',
            'image/png': '.png',
            'image/webp': '.webp'
        };

        const extension = extensions[req.file.mimetype];
        const key = `products/${randomUUID()}${extension}`;

        await s3.send(new PutObjectCommand({
            Bucket: S3_BUCKET,
            Key: key,
            Body: req.file.buffer,
            ContentType: req.file.mimetype
        }));

        return res.status(201).json({
            message: 'Image uploaded successfully.',
            key
        });

    } catch (error) {
        console.error('UPLOAD ERROR:', error);

        return res.status(500).json({
            message: error.message
        });
    }
});
// ----------------------------------------
// UPLOAD ERROR HANDLER
// ----------------------------------------

app.use((error, req, res, next) => {
    if (error instanceof multer.MulterError) {
        return res.status(400).json({
            message: error.message
        });
    }

    if (error.message === 'Only JPG, PNG and WEBP images are allowed.') {
        return res.status(400).json({
            message: error.message
        });
    }

    console.error(error);

    res.status(500).json({
        message: 'An unexpected server error occurred.'
    });
});

// ----------------------------------------
// START SERVER
// ----------------------------------------

app.listen(port, () => {
    console.log(`Server running at http://localhost:${port}`)
})
